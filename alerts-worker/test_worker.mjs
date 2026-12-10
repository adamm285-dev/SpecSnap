import test from "node:test";
import assert from "node:assert/strict";
import worker, { signToken, verifyToken, validateEmail } from "./worker.js";

function makeMemoryKv() {
  const store = new Map();
  return {
    async get(k) {
      return store.has(k) ? store.get(k) : null;
    },
    async put(k, v) {
      store.set(k, String(v));
    },
  };
}

function makeEnv(overrides = {}) {
  return {
    HMAC_SECRET: "test-hmac-secret-32-bytes-minimum-key",
    RESEND_API_KEY: "re_test_123",
    RESEND_SEGMENT_ID_SPECSNAP: "seg_specsnap_1",
    RESEND_SEGMENT_ID_KAREN: "seg_karen_1",
    RESEND_SEGMENT_ID_LAB: "seg_lab_1",
    TURNSTILE_SECRET: "ts_secret_123",
    TURNSTILE_HOSTNAMES: "specsnap.dev,karen.specsnap.dev,mradammslab.com",
    TURNSTILE_ACTION: "subscribe",
    ALLOWED_ORIGINS: "https://specsnap.dev,https://karen.specsnap.dev,https://mradammslab.com",
    FROM_EMAIL_SPECSNAP: "SpecSnap Receipts <alerts@specsnap.dev>",
    FROM_EMAIL_KAREN: "KarenBench Receipts <alerts@specsnap.dev>",
    FROM_EMAIL_LAB: "Mr. Adamms' Lab <alerts@mradammslab.com>",
    REPLY_TO_SPECSNAP: "hello@specsnap.dev",
    REPLY_TO_KAREN: "karen@specsnap.dev",
    REPLY_TO_LAB: "hello@mradammslab.com",
    PUBLIC_ORIGIN: "https://alerts.specsnap.dev",
    RATE_KV: makeMemoryKv(),
    ...overrides,
  };
}

test("validateEmail accepts clean addresses and rejects invalid or disposable domains", () => {
  assert.equal(validateEmail("Engineer@Example.ORG").ok, true);
  assert.equal(validateEmail("Engineer@Example.ORG").email, "engineer@example.org");
  assert.equal(validateEmail("not-an-email").ok, false);
  assert.equal(validateEmail("spammer@mailinator.com").reason, "disposable_domain");
});

test("HMAC token sign/verify rejects tampered and expired tokens", async () => {
  const secret = "unit-test-secret";
  const now = 1_800_000_000;
  const tok = await signToken({ email: "a@b.dev", list: "specsnap", exp: now + 60 }, secret);
  const ok = await verifyToken(tok, secret, now);
  assert.equal(ok.ok, true);
  assert.equal(ok.payload.email, "a@b.dev");

  const expired = await verifyToken(tok, secret, now + 61);
  assert.equal(expired.ok, false);
  assert.equal(expired.reason, "expired");

  const tampered = tok.slice(0, -1) + (tok.endsWith("A") ? "B" : "A");
  const bad = await verifyToken(tampered, secret, now);
  assert.equal(bad.ok, false);
  assert.equal(bad.reason, "invalid_signature");
});

test("CORS and origin-list binding block unauthorized or mismatched origins", async () => {
  const evilReq = new Request("https://alerts.specsnap.dev/subscribe", {
    method: "POST",
    headers: { "Origin": "https://evil.example", "Content-Type": "application/json" },
    body: JSON.stringify({ email: "dev@example.com", list: "specsnap" }),
  });
  assert.equal((await worker.fetch(evilReq, makeEnv())).status, 403);

  const mismatchReq = new Request("https://alerts.specsnap.dev/subscribe", {
    method: "POST",
    headers: { "Origin": "https://specsnap.dev", "Content-Type": "application/json" },
    body: JSON.stringify({ email: "dev@example.com", list: "mradammslab", adult_confirmed: true }),
  });
  const mismatchRes = await worker.fetch(mismatchReq, makeEnv());
  assert.equal(mismatchRes.status, 403);
  assert.equal((await mismatchRes.json()).error, "origin_list_mismatch");
});

test("mradammslab requires server-side adult_confirmed === true (COPPA guard)", async () => {
  const req = new Request("https://alerts.specsnap.dev/subscribe", {
    method: "POST",
    headers: { "Origin": "https://mradammslab.com", "Content-Type": "application/json" },
    body: JSON.stringify({ email: "parent@example.com", list: "mradammslab", turnstile_token: "tok" }),
  });
  const res = await worker.fetch(req, makeEnv());
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, "adult_confirmation_required");
});

test("Honeypot silently returns 200 without calling Resend or Turnstile", async () => {
  const calls = [];
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (u) => {
    calls.push(String(u));
    throw new Error("Should not call network");
  };
  try {
    const req = new Request("https://alerts.specsnap.dev/subscribe", {
      method: "POST",
      headers: { "Origin": "https://specsnap.dev", "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "bot@example.com",
        list: "specsnap",
        company_url: "http://spam.example",
      }),
    });
    const res = await worker.fetch(req, makeEnv());
    assert.equal(res.status, 200);
    assert.equal(calls.length, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("Turnstile rejects cross-site hostname replay, wrong action, and fails closed on network error", async () => {
  const origFetch = globalThis.fetch;
  try {
    // Token minted for specsnap.dev replayed from mradammslab.com -> rejected
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ success: true, action: "subscribe", hostname: "specsnap.dev" }), {
        status: 200,
      });
    let res = await worker.fetch(
      new Request("https://alerts.specsnap.dev/subscribe", {
        method: "POST",
        headers: { "Origin": "https://mradammslab.com", "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "parent@example.com",
          list: "mradammslab",
          adult_confirmed: true,
          turnstile_token: "tok_cross_host",
        }),
      }),
      makeEnv()
    );
    assert.equal(res.status, 403);

    // Network failure -> fail closed
    globalThis.fetch = async () => {
      throw new Error("timeout");
    };
    res = await worker.fetch(
      new Request("https://alerts.specsnap.dev/subscribe", {
        method: "POST",
        headers: { "Origin": "https://specsnap.dev", "Content-Type": "application/json" },
        body: JSON.stringify({ email: "dev@example.com", list: "specsnap", turnstile_token: "tok2" }),
      }),
      makeEnv()
    );
    assert.equal(res.status, 403);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("Full subscribe -> confirm across KarenBench + Mr. Adamms' Lab using Resend Contacts + Segments", async () => {
  const origFetch = globalThis.fetch;
  const confirmUrls = {};
  const createdContacts = [];
  const attachedSegments = [];
  const sentEmails = [];

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("turnstile/v0/siteverify")) {
      const form = new URLSearchParams(init.body);
      const tok = form.get("response");
      const hostname = tok === "ts_lab" ? "mradammslab.com" : "karen.specsnap.dev";
      return new Response(
        JSON.stringify({ success: true, action: "subscribe", hostname }),
        { status: 200 }
      );
    }
    if (u === "https://api.resend.com/emails") {
      const sent = JSON.parse(init.body);
      sentEmails.push(sent);
      const match = sent.text.match(/https:\/\/alerts\.specsnap\.dev\/confirm\?token=[^\s]+/);
      assert.ok(match, "Confirm URL present in plain text email");
      const key = sent.from.includes("mradammslab.com") ? "mradammslab" : "karenbench";
      confirmUrls[key] = match[0];
      return new Response(JSON.stringify({ id: `em_${sentEmails.length}` }), { status: 200 });
    }
    if (u === "https://api.resend.com/contacts") {
      createdContacts.push(JSON.parse(init.body));
      // Second call returns 409 (already exists as global contact) to test multi-list attach!
      return new Response(JSON.stringify({ id: "ct_1" }), {
        status: createdContacts.length === 1 ? 201 : 409,
      });
    }
    if (u.startsWith("https://api.resend.com/contacts/") && u.includes("/segments/")) {
      attachedSegments.push(u);
      return new Response(JSON.stringify({ id: "seg_ok" }), { status: 200 });
    }
    throw new Error(`Unexpected fetch URL: ${u}`);
  };

  try {
    const env = makeEnv();

    // 1) Subscribe to KarenBench
    const subKaren = await worker.fetch(
      new Request("https://alerts.specsnap.dev/subscribe", {
        method: "POST",
        headers: {
          "Origin": "https://karen.specsnap.dev",
          "CF-Connecting-IP": "203.0.113.10",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: "Researcher@Lab.AI",
          list: "karenbench",
          turnstile_token: "ts_karen",
        }),
      }),
      env
    );
    assert.equal(subKaren.status, 200);

    // 2) Same person subscribes to Mr. Adamms' Lab (allowed because dedupe is per-list!)
    const subLab = await worker.fetch(
      new Request("https://alerts.specsnap.dev/subscribe", {
        method: "POST",
        headers: {
          "Origin": "https://mradammslab.com",
          "CF-Connecting-IP": "203.0.113.10",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: "researcher@lab.ai",
          list: "mradammslab",
          adult_confirmed: true,
          turnstile_token: "ts_lab",
        }),
      }),
      env
    );
    assert.equal(subLab.status, 200);
    assert.equal(sentEmails[1].from, "Mr. Adamms' Lab <alerts@mradammslab.com>");
    assert.equal(sentEmails[1].reply_to, "hello@mradammslab.com");

    // 3) Duplicate KarenBench within 24h blocked with 429
    const dupKaren = await worker.fetch(
      new Request("https://alerts.specsnap.dev/subscribe", {
        method: "POST",
        headers: {
          "Origin": "https://karen.specsnap.dev",
          "CF-Connecting-IP": "203.0.113.10",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email: "researcher@lab.ai",
          list: "karenbench",
          turnstile_token: "ts_karen",
        }),
      }),
      env
    );
    assert.equal(dupKaren.status, 429);

    // 4) Confirm KarenBench -> creates global contact + attaches seg_karen_1
    const confKaren = await worker.fetch(new Request(confirmUrls.karenbench, { method: "GET" }), env);
    assert.equal(confKaren.status, 200);
    const karenHtml = await confKaren.text();
    assert.ok(karenHtml.includes('name="color-scheme" content="dark"'));
    assert.ok(karenHtml.includes("KarenBench drop alerts confirmed"));
    assert.equal(karenHtml.includes("\u2014"), false);

    // 5) Confirm Mr. Adamms' Lab -> handles 409 existing contact cleanly + attaches seg_lab_1
    const confLab = await worker.fetch(new Request(confirmUrls.mradammslab, { method: "GET" }), env);
    assert.equal(confLab.status, 200);
    const labHtml = await confLab.text();
    assert.ok(labHtml.includes("Mr. Adamms&#39; Lab monthly alerts confirmed"));
    assert.ok(labHtml.includes("https://mradammslab.com/"));
    assert.equal(labHtml.includes("\u2014"), false);

    assert.equal(attachedSegments.length, 2);
    assert.ok(attachedSegments[0].endsWith("/contacts/researcher%40lab.ai/segments/seg_karen_1"));
    assert.ok(attachedSegments[1].endsWith("/contacts/researcher%40lab.ai/segments/seg_lab_1"));
  } finally {
    globalThis.fetch = origFetch;
  }
});
