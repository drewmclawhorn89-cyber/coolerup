#!/usr/bin/env node
/**
 * Coolerup auth doctor.
 *
 * Every sign-in path is backed by a third-party console setting that code
 * cannot change: Supabase provider credentials, Firebase authorised domains,
 * and the SMS provider's billing state. When one of them lapses, the app just
 * says "login failed" and the real cause is invisible.
 *
 * This script probes each backend directly and prints what is actually broken,
 * so a deploy can be checked in seconds instead of by clicking through the app.
 *
 *   node scripts/doctor.mjs
 *   SUPABASE_URL=... SUPABASE_PUBLISHABLE_KEY=... node scripts/doctor.mjs
 *
 * It never sends a real SMS: the phone probe uses a deliberately invalid
 * number, so the provider rejects it before delivery.
 */

const DEFAULT_URL = "https://ojpwnulpmqfmjwqaplwe.supabase.co";
const DEFAULT_KEY = "sb_publishable_QbnGuzEi9QRPgWbEixB-lw_O2-f_0Qy";

const SUPABASE_URL = (process.env.SUPABASE_URL || DEFAULT_URL).replace(/\/+$/, "");
const SUPABASE_KEY = process.env.SUPABASE_PUBLISHABLE_KEY || DEFAULT_KEY;

const OK = "OK";
const BROKEN = "BROKEN";
const UNKNOWN = "UNKNOWN";

const rows = [];
function record(path, status, detail) {
  rows.push({ path, status, detail });
}

async function probe(url, init) {
  try {
    const res = await fetch(url, init);
    const text = await res.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text.slice(0, 200) };
    }
    return { status: res.status, body, location: res.headers.get("location") };
  } catch (error) {
    return { status: 0, body: { error: String(error) }, location: null };
  }
}

const authHeaders = { apikey: SUPABASE_KEY, "Content-Type": "application/json" };

async function checkSettings() {
  const res = await probe(`${SUPABASE_URL}/auth/v1/settings`, { headers: authHeaders });
  if (res.status !== 200 || !res.body?.external) {
    return { reachable: false, external: {}, raw: res.body };
  }
  return { reachable: true, external: res.body.external, raw: res.body };
}

async function checkEmail() {
  // A nonexistent account must come back as invalid_credentials. Anything else
  // (network error, 5xx, disabled email) means the path is not usable.
  const res = await probe(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({
      email: "auth-doctor-probe@example.invalid",
      password: "not-a-real-password",
    }),
  });
  const code = res.body?.error_code ?? "";
  if (res.status === 400 && code === "invalid_credentials") {
    record("Email + password", OK, "Supabase accepted the request (bad credentials rejected)");
    return;
  }
  if (res.status === 400 && /email.*(disabled|not enabled)/i.test(res.body?.msg ?? "")) {
    record("Email + password", BROKEN, "Email provider disabled in Supabase");
    return;
  }
  record(
    "Email + password",
    BROKEN,
    `unexpected ${res.status}: ${res.body?.msg ?? res.body?.error ?? "no response"}`,
  );
}

async function checkOAuth(provider, label) {
  const res = await probe(
    `${SUPABASE_URL}/auth/v1/authorize?provider=${provider}&redirect_to=${encodeURIComponent("https://coolerloop.app/auth/callback")}`,
    { headers: authHeaders, redirect: "manual" },
  );
  const msg = res.body?.msg ?? "";
  if (res.location) {
    record(label, OK, "Supabase redirects to the provider");
    return;
  }
  if (/missing oauth secret/i.test(msg)) {
    record(label, BROKEN, "provider enabled but client secret missing in Supabase");
    return;
  }
  if (/unsupported provider/i.test(msg)) {
    record(label, BROKEN, "provider not enabled in Supabase");
    return;
  }
  record(label, BROKEN, `${res.status}: ${msg || "no redirect"}`);
}

async function checkPhone() {
  // Deliberately invalid number: Supabase/Twilio rejects it before sending, so
  // this proves the SMS provider is wired without spending a message.
  const res = await probe(`${SUPABASE_URL}/auth/v1/otp`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({ phone: "123" }),
  });
  const msg = res.body?.msg ?? "";
  if (/trial account has expired|upgrade your account/i.test(msg)) {
    record("Phone SMS (Supabase/Twilio)", BROKEN, "Twilio trial expired — upgrade or swap provider");
    return;
  }
  if (/sms_send_failed/i.test(res.body?.error_code ?? "")) {
    record("Phone SMS (Supabase/Twilio)", BROKEN, `provider rejected send: ${msg}`);
    return;
  }
  if (res.status === 200 || res.status === 429) {
    record("Phone SMS (Supabase/Twilio)", OK, "SMS provider accepted the request");
    return;
  }
  record("Phone SMS (Supabase/Twilio)", UNKNOWN, `${res.status}: ${msg || "no detail"}`);
}

function checkFirebase() {
  // Authorised domains live behind the Firebase Admin API, which needs a
  // service account. Without one we can only state the requirement.
  record(
    "Firebase (Google/Apple/Microsoft/Phone)",
    UNKNOWN,
    "cannot verify without a service account — confirm the deploy host is listed in Authentication → Settings → Authorized domains",
  );
}

function print() {
  const width = Math.max(...rows.map((r) => r.path.length));
  console.log("");
  console.log(`Supabase: ${SUPABASE_URL}`);
  console.log("");
  for (const r of rows) {
    const mark = r.status === OK ? "✔" : r.status === BROKEN ? "✘" : "?";
    console.log(`  ${mark} ${r.path.padEnd(width)}  ${r.status.padEnd(7)}  ${r.detail}`);
  }
  console.log("");
  const broken = rows.filter((r) => r.status === BROKEN);
  if (broken.length === 0) {
    console.log("No broken auth paths detected.");
    return;
  }
  console.log(`${broken.length} broken path(s). Fixes:`);
  for (const r of broken) {
    if (r.path.startsWith("Email")) {
      console.log("  • Supabase → Authentication → Providers → Email: enable it.");
    } else if (r.path.includes("Twilio")) {
      console.log("  • Twilio: trial expired. Upgrade, or set a different SMS provider in Supabase.");
    } else if (r.detail.includes("client secret")) {
      console.log(
        `  • Supabase → Authentication → Providers → ${r.path.split(" ")[0]}: paste the OAuth client ID and secret.`,
      );
    } else {
      console.log(`  • Supabase → Authentication → Providers → ${r.path.split(" ")[0]}: enable it.`);
    }
  }
  console.log("");
}

const settings = await checkSettings();
if (!settings.reachable) {
  console.log(`Could not reach Supabase at ${SUPABASE_URL}.`);
  console.log(JSON.stringify(settings.raw, null, 2));
  process.exit(1);
}

await checkEmail();
await checkOAuth("google", "Google (Supabase OAuth)");
await checkOAuth("apple", "Apple (Supabase OAuth)");
await checkOAuth("azure", "Microsoft (Supabase OAuth)");
await checkPhone();
checkFirebase();
print();
