// alerts.specsnap.dev: $0/mo stateless HMAC double-opt-in alert Worker for
// specsnap.dev, karen.specsnap.dev, and mradammslab.com.
// Zero database required. Enforces strict per-list CORS, honeypot, disposable-domain filter,
// canonical Turnstile siteverify (fail-closed + hostname-matched), server-side COPPA 18+
// confirmation on mradammslab.com, per-IP + per-list-email rate limits, and 24h HMAC-SHA256
// confirmation before adding any address to Resend Global Contacts + Segments.

const DEFAULT_ALLOWED_ORIGINS = [
  "https://specsnap.dev",
  "https://karen.specsnap.dev",
  "https://mradammslab.com",
];

const DEFAULT_TURNSTILE_HOSTS = [
  "specsnap.dev",
  "karen.specsnap.dev",
  "mradammslab.com",
];

const VALID_LISTS = {
  specsnap: {
    label: "SpecSnap",
    homeUrl: "https://specsnap.dev/",
    feedUrl: "https://specsnap.dev/feed.xml",
    allowedOrigin: "https://specsnap.dev",
    fromEnv: "FROM_EMAIL_SPECSNAP",
    defaultFrom: "SpecSnap Receipts <alerts@specsnap.dev>",
    replyToEnv: "REPLY_TO_SPECSNAP",
    defaultReplyTo: "hello@specsnap.dev",
    segmentEnv: "RESEND_SEGMENT_ID_SPECSNAP",
    legacyAudienceEnv: "RESEND_AUDIENCE_ID_SPECSNAP",
    subject: "Confirm SpecSnap model-drop alerts",
    heading: "SpecSnap drop alerts confirmed",
    cadence: "when a new frontier model run is published on SpecSnap (1 email per drop, zero spam)",
    requiresAdult: false,
  },
  karenbench: {
    label: "KarenBench",
    homeUrl: "https://karen.specsnap.dev/",
    feedUrl: "https://karen.specsnap.dev/feed.xml",
    allowedOrigin: "https://karen.specsnap.dev",
    fromEnv: "FROM_EMAIL_KAREN",
    defaultFrom: "KarenBench Receipts <alerts@specsnap.dev>",
    replyToEnv: "REPLY_TO_KAREN",
    defaultReplyTo: "karen@specsnap.dev",
    segmentEnv: "RESEND_SEGMENT_ID_KAREN",
    legacyAudienceEnv: "RESEND_AUDIENCE_ID_KAREN",
    subject: "Confirm KarenBench model-drop alerts",
    heading: "KarenBench drop alerts confirmed",
    cadence: "when a new frontier model run is published on KarenBench (1 email per drop, zero spam)",
    requiresAdult: false,
  },
  mradammslab: {
    label: "Mr. Adamms' Lab",
    homeUrl: "https://mradammslab.com/",
    feedUrl: "https://mradammslab.com/feed.xml",
    allowedOrigin: "https://mradammslab.com",
    fromEnv: "FROM_EMAIL_LAB",
    defaultFrom: "Mr. Adamms' Lab <alerts@mradammslab.com>",
    replyToEnv: "REPLY_TO_LAB",
    defaultReplyTo: "hello@mradammslab.com",
    segmentEnv: "RESEND_SEGMENT_ID_LAB",
    legacyAudienceEnv: "RESEND_AUDIENCE_ID_LAB",
    subject: "Confirm Mr. Adamms' Lab monthly workshop alerts",
    heading: "Mr. Adamms' Lab monthly alerts confirmed",
    cadence: "in our occasional monthly roundup of new episodes, interactive labs, and printable field sheets on Mr. Adamms' Lab (for parents and educators, never daily, zero spam)",
    requiresAdult: true,
  },
};

const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com",
  "guerrillamail.com",
  "guerrillamail.net",
  "sharklasers.com",
  "yopmail.com",
  "10minutemail.com",
  "temp-mail.org",
  "tempmail.com",
  "throwawaymail.com",
  "trashmail.com",
  "dispostable.com",
  "maildrop.cc",
  "getnada.com",
  "mintemail.com",
  "fakeinbox.com",
]);

const EMAIL_RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

const TOKEN_TTL_SEC = 24 * 60 * 60;
const IP_WINDOW_SEC = 60 * 60;
const IP_MAX_HITS = 5;
const EMAIL_DEDUPE_SEC = 24 * 60 * 60;

function parseCsvSet(value, fallback) {
  const list = (value || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  return new Set(list.length > 0 ? list : fallback);
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function b64urlEncode(bytes) {
  let binary = "";
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 1) {
    binary += String.fromCharCode(arr[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64urlDecode(str) {
  if (typeof str !== "string" || !/^[A-Za-z0-9_-]+$/.test(str)) {
    throw new Error("Invalid base64url token");
  }
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function importHmacKey(secret) {
  const raw = new TextEncoder().encode(secret);
  return crypto.subtle.importKey(
    "raw",
    raw,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
}

export async function signToken(payload, secret) {
  const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));
  const payloadB64 = b64urlEncode(payloadBytes);
  const key = await importHmacKey(secret);
  const sig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadB64))
  );
  return `${payloadB64}.${b64urlEncode(sig)}`;
}

export async function verifyToken(token, secret, nowSec = Math.floor(Date.now() / 1000)) {
  if (typeof token !== "string" || token.length > 1024) {
    return { ok: false, reason: "malformed" };
  }
  const parts = token.split(".");
  if (parts.length !== 2) {
    return { ok: false, reason: "malformed" };
  }
  const [payloadB64, sigB64] = parts;
  let providedSig;
  try {
    providedSig = b64urlDecode(sigB64);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  const key = await importHmacKey(secret);
  const expectedSig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadB64))
  );
  if (!timingSafeEqual(providedSig, expectedSig)) {
    return { ok: false, reason: "invalid_signature" };
  }
  let payload;
  try {
    payload = JSON.parse(new TextDecoder().decode(b64urlDecode(payloadB64)));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (!payload || typeof payload.exp !== "number" || payload.exp < nowSec) {
    return { ok: false, reason: "expired" };
  }
  if (typeof payload.email !== "string" || !VALID_LISTS[payload.list]) {
    return { ok: false, reason: "invalid_payload" };
  }
  return { ok: true, payload };
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function validateEmail(raw) {
  if (typeof raw !== "string") return { ok: false, reason: "missing_email" };
  const email = raw.trim().toLowerCase();
  if (email.length < 5 || email.length > 254 || !EMAIL_RE.test(email)) {
    return { ok: false, reason: "invalid_email" };
  }
  const domain = email.split("@")[1] || "";
  if (DISPOSABLE_DOMAINS.has(domain)) {
    return { ok: false, reason: "disposable_domain" };
  }
  return { ok: true, email };
}

async function checkRateLimits(env, clientIp, email, listKey) {
  if (!env.RATE_KV) {
    return { allowed: true };
  }
  const ipKey = `rl:ip:${await sha256Hex(clientIp || "unknown")}`;
  const emailKey = `rl:email:${listKey}:${await sha256Hex(email)}`;

  const existingEmail = await env.RATE_KV.get(emailKey);
  if (existingEmail) {
    return { allowed: false, reason: "email_cooldown" };
  }

  const rawCount = await env.RATE_KV.get(ipKey);
  const count = rawCount ? parseInt(rawCount, 10) : 0;
  if (Number.isFinite(count) && count >= IP_MAX_HITS) {
    return { allowed: false, reason: "ip_rate_limit" };
  }

  await Promise.all([
    env.RATE_KV.put(ipKey, String((Number.isFinite(count) ? count : 0) + 1), {
      expirationTtl: IP_WINDOW_SEC,
    }),
    env.RATE_KV.put(emailKey, "1", { expirationTtl: EMAIL_DEDUPE_SEC }),
  ]);
  return { allowed: true };
}

async function verifyTurnstile(env, token, clientIp, expectedOriginHost) {
  if (!env.TURNSTILE_SECRET) {
    return { ok: true, skipped: true };
  }
  const expectedAction = env.TURNSTILE_ACTION || "subscribe";
  const expectedHostnames = parseCsvSet(env.TURNSTILE_HOSTNAMES, DEFAULT_TURNSTILE_HOSTS);

  if (
    typeof token !== "string" ||
    token.length === 0 ||
    token.length > 2048 ||
    expectedHostnames.size === 0
  ) {
    return { ok: false, reason: "missing_turnstile_token" };
  }

  let result;
  try {
    const resp = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({
        secret: env.TURNSTILE_SECRET,
        response: token,
        remoteip: clientIp || "",
      }),
    });
    if (!resp.ok) {
      return { ok: false, reason: `siteverify_http_${resp.status}` };
    }
    result = await resp.json();
  } catch {
    return { ok: false, reason: "siteverify_network_error" };
  }

  if (
    !result ||
    result.success !== true ||
    result.action !== expectedAction ||
    !expectedHostnames.has(result.hostname) ||
    (expectedOriginHost && result.hostname !== expectedOriginHost)
  ) {
    return { ok: false, reason: "siteverify_rejected" };
  }
  return { ok: true };
}

function corsHeaders(origin, allowedOrigins) {
  const headers = {
    "Vary": "Origin",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "X-Content-Type-Options": "nosniff",
  };
  if (origin && allowedOrigins.has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function jsonResp(body, status, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

function darkHtmlPage(title, heading, message, backUrl, backLabel, status = 200) {
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="dark">
  <title>${escapeHtml(title)}</title>
  <style>
    :root { color-scheme: dark; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px;
      background: #05070C;
      color: #E6ECF5;
      font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
    }
    .card {
      max-width: 520px;
      width: 100%;
      background: #0D1320;
      border: 1px solid #243047;
      border-radius: 12px;
      padding: 28px;
      box-sizing: border-box;
    }
    h1 { margin: 0 0 12px; font-size: 1.35rem; color: #F8FAFC; }
    p { margin: 0 0 20px; line-height: 1.55; color: #B4C0D4; }
    a {
      display: inline-block;
      padding: 10px 16px;
      border-radius: 8px;
      background: #1A253A;
      border: 1px solid #334668;
      color: #93C5FD;
      text-decoration: none;
      font-weight: 600;
    }
    a:hover { background: #22304B; }
  </style>
</head>
<body>
  <main class="card">
    <h1>${escapeHtml(heading)}</h1>
    <p>${escapeHtml(message)}</p>
    <a href="${escapeHtml(backUrl)}">${escapeHtml(backLabel)}</a>
  </main>
</body>
</html>`;
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  });
}

async function sendConfirmEmail(env, email, listKey, confirmUrl) {
  const meta = VALID_LISTS[listKey];
  const fromAddr = env[meta.fromEnv] || env.FROM_EMAIL || meta.defaultFrom;
  const replyTo = env[meta.replyToEnv] || env.REPLY_TO_EMAIL || meta.defaultReplyTo;

  const textBody = [
    `${meta.subject}:`,
    "",
    confirmUrl,
    "",
    `You will only receive an email ${meta.cadence}.`,
    "If you did not request this, simply ignore this message and your address will never be stored.",
    "",
    `Prefer RSS? Subscribe directly: ${meta.feedUrl}`,
  ].join("\n");

  const htmlBody = `<!DOCTYPE html>
<html>
<body style="margin:0;padding:24px;background:#05070C;color:#E6ECF5;font-family:system-ui,sans-serif;">
  <div style="max-width:520px;margin:0 auto;background:#0D1320;border:1px solid #243047;border-radius:10px;padding:24px;">
    <h2 style="margin:0 0 12px;color:#F8FAFC;">${escapeHtml(meta.subject)}</h2>
    <p style="margin:0 0 18px;color:#B4C0D4;line-height:1.5;">
      Click below to confirm your address. You will only hear from us ${escapeHtml(meta.cadence)}.
    </p>
    <p style="margin:0 0 18px;">
      <a href="${escapeHtml(confirmUrl)}" style="display:inline-block;padding:10px 16px;background:#2563EB;color:#FFFFFF;text-decoration:none;border-radius:6px;font-weight:600;">Confirm subscription</a>
    </p>
    <p style="margin:0;font-size:13px;color:#8B9AB5;line-height:1.5;">
      Link expires in 24 hours. If you did not request this, ignore this email and nothing will be saved.
    </p>
  </div>
</body>
</html>`;

  const payload = {
    from: fromAddr,
    to: [email],
    subject: meta.subject,
    text: textBody,
    html: htmlBody,
  };
  if (replyTo) {
    payload.reply_to = replyTo;
  }

  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    const errText = await resp.text().catch(() => "");
    throw new Error(`Resend email error (${resp.status}): ${errText.slice(0, 160)}`);
  }
}

async function addResendContact(env, email, listKey) {
  const meta = VALID_LISTS[listKey];
  const segmentId = env[meta.segmentEnv] || env[meta.legacyAudienceEnv] || env.RESEND_SEGMENT_ID;
  if (!segmentId) {
    throw new Error(`Missing Resend segment ID binding for ${listKey}`);
  }

  // Step 1: Create or upsert the global Resend contact (409 means contact already exists).
  const createResp = await fetch("https://api.resend.com/contacts", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({
      email,
      unsubscribed: false,
    }),
  });
  if (!createResp.ok && createResp.status !== 409) {
    const errText = await createResp.text().catch(() => "");
    throw new Error(`Resend contact create error (${createResp.status}): ${errText.slice(0, 160)}`);
  }

  // Step 2: Attach contact to the specific list segment without disturbing other segments.
  const segResp = await fetch(
    `https://api.resend.com/contacts/${encodeURIComponent(email)}/segments/${encodeURIComponent(segmentId)}`,
    {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({}),
    }
  );
  if (!segResp.ok && segResp.status !== 409) {
    const errText = await segResp.text().catch(() => "");
    throw new Error(`Resend segment attach error (${segResp.status}): ${errText.slice(0, 160)}`);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const allowedOrigins = parseCsvSet(env.ALLOWED_ORIGINS, DEFAULT_ALLOWED_ORIGINS);
    const origin = request.headers.get("Origin") || "";
    const ch = corsHeaders(origin, allowedOrigins);

    if (request.method === "OPTIONS" && url.pathname === "/subscribe") {
      if (!origin || !allowedOrigins.has(origin)) {
        return new Response(null, { status: 403 });
      }
      return new Response(null, { status: 204, headers: ch });
    }

    if (request.method === "GET" && url.pathname === "/health") {
      return jsonResp({ ok: true, service: "specsnap-alerts", lists: Object.keys(VALID_LISTS) }, 200);
    }

    if (request.method === "POST" && url.pathname === "/subscribe") {
      if (!origin || !allowedOrigins.has(origin)) {
        return jsonResp({ ok: false, error: "origin_not_allowed" }, 403, ch);
      }
      if (!env.HMAC_SECRET || !env.RESEND_API_KEY) {
        return jsonResp({ ok: false, error: "service_not_configured" }, 503, ch);
      }

      let body;
      try {
        body = await request.json();
      } catch {
        return jsonResp({ ok: false, error: "invalid_json" }, 400, ch);
      }

      // Honeypot: silently accept so automated bots stop probing
      if (body && typeof body.company_url === "string" && body.company_url.trim().length > 0) {
        return jsonResp({ ok: true, status: "check_inbox" }, 200, ch);
      }

      const listKey = typeof body?.list === "string" ? body.list.trim().toLowerCase() : "specsnap";
      const meta = VALID_LISTS[listKey];
      if (!meta) {
        return jsonResp({ ok: false, error: "invalid_list" }, 400, ch);
      }

      if (meta.allowedOrigin && origin !== meta.allowedOrigin) {
        return jsonResp({ ok: false, error: "origin_list_mismatch" }, 403, ch);
      }

      if (meta.requiresAdult && body?.adult_confirmed !== true) {
        return jsonResp({ ok: false, error: "adult_confirmation_required" }, 400, ch);
      }

      const emailCheck = validateEmail(body?.email);
      if (!emailCheck.ok) {
        return jsonResp({ ok: false, error: emailCheck.reason }, 400, ch);
      }

      const clientIp =
        request.headers.get("CF-Connecting-IP") ||
        (request.headers.get("X-Forwarded-For") || "").split(",")[0].trim() ||
        "unknown";

      let expectedOriginHost = "";
      try {
        expectedOriginHost = new URL(origin).hostname;
      } catch {
        expectedOriginHost = "";
      }

      const turnstile = await verifyTurnstile(env, body?.turnstile_token, clientIp, expectedOriginHost);
      if (!turnstile.ok) {
        return jsonResp({ ok: false, error: "bot_check_failed" }, 403, ch);
      }

      const rl = await checkRateLimits(env, clientIp, emailCheck.email, listKey);
      if (!rl.allowed) {
        return jsonResp({ ok: false, error: rl.reason }, 429, ch);
      }

      const nowSec = Math.floor(Date.now() / 1000);
      const token = await signToken(
        { email: emailCheck.email, list: listKey, exp: nowSec + TOKEN_TTL_SEC },
        env.HMAC_SECRET
      );
      const publicBase = (env.PUBLIC_ORIGIN || url.origin).replace(/\/+$/, "");
      const confirmUrl = `${publicBase}/confirm?token=${encodeURIComponent(token)}`;

      try {
        await sendConfirmEmail(env, emailCheck.email, listKey, confirmUrl);
      } catch {
        return jsonResp({ ok: false, error: "delivery_failed" }, 502, ch);
      }

      return jsonResp({ ok: true, status: "check_inbox" }, 200, ch);
    }

    if (request.method === "GET" && url.pathname === "/confirm") {
      if (!env.HMAC_SECRET || !env.RESEND_API_KEY) {
        return darkHtmlPage(
          "Alerts Unavailable",
          "Service not configured",
          "Alert confirmations are temporarily unavailable. You can still follow updates anytime via RSS.",
          "https://specsnap.dev/",
          "Back to SpecSnap",
          503
        );
      }

      const token = url.searchParams.get("token") || "";
      const verified = await verifyToken(token, env.HMAC_SECRET);
      if (!verified.ok) {
        const msg =
          verified.reason === "expired"
            ? "This confirmation link expired after 24 hours. Enter your email again on the site if you still want release alerts."
            : "This confirmation link is invalid or tampered. No email address was added.";
        return darkHtmlPage(
          "Link Invalid or Expired",
          "Confirmation link expired or invalid",
          msg,
          "https://specsnap.dev/",
          "Back to SpecSnap",
          400
        );
      }

      const { email, list } = verified.payload;
      const meta = VALID_LISTS[list];
      try {
        await addResendContact(env, email, list);
      } catch {
        return darkHtmlPage(
          "Confirmation Error",
          "Could not complete confirmation",
          "Please retry clicking the confirmation link in a moment, or subscribe directly via the RSS feed.",
          meta.homeUrl,
          `Back to ${meta.label}`,
          502
        );
      }

      return darkHtmlPage(
        `${meta.label} Alerts Confirmed`,
        meta.heading,
        `You are on the list. You will only hear from us ${meta.cadence}. Unsubscribe anytime in one click.`,
        meta.homeUrl,
        `Return to ${meta.label}`,
        200
      );
    }

    return jsonResp({ ok: false, error: "not_found" }, 404);
  },
};
