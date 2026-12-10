# SpecSnap & Mr. Adamms' Lab Alerts Worker (`alerts.specsnap.dev`)

Stateless `$0/mo` double-opt-in release alert Worker serving all three sites:
- `https://specsnap.dev` (`list: "specsnap"`)
- `https://karen.specsnap.dev` (`list: "karenbench"`)
- `https://mradammslab.com` (`list: "mradammslab"`, requires `adult_confirmed: true`)

## Anti-Bot & Abuse Controls
1. **Strict Per-List CORS & Origin Binding:** Rejects unknown origins and cross-site list mismatches.
2. **Cloudflare Turnstile (Fail-Closed):** Verifies `success`, `action === "subscribe"`, and exact hostname match against the request `Origin`.
3. **Server-Side Rate Limiting (`RATE_KV`):** `5` attempts per IP per hour + `24h` per-email per-list dedupe.
4. **Honeypot & Disposable Domain Filter:** Silently swallows filled `company_url` and blocks throwaway domains.
5. **Stateless 24h HMAC-SHA256 Double Opt-In:** Unverified addresses are never stored in Resend.
6. **COPPA Guard:** `mradammslab` rejects submissions unless `adult_confirmed === true`.

## Local Tests
```powershell
node --test test_worker.mjs
```

## Secret Binding & Deploy
```powershell
cd C:\Users\adamm_000\Desktop\SpecSnap\alerts-worker
# Generate a random 32-byte HMAC secret and bind secrets interactively:
npx wrangler secret put HMAC_SECRET
npx wrangler secret put TURNSTILE_SECRET
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put RESEND_SEGMENT_ID_SPECSNAP
npx wrangler secret put RESEND_SEGMENT_ID_KAREN
npx wrangler secret put RESEND_SEGMENT_ID_LAB
npx wrangler deploy
```
