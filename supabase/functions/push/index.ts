// Phone notifications (web push) for the owner.
// When something starts waiting for the owner in the ERP (agent_inbox, any kind but a Claude request), the database calls this function once for that item
// ("inbox"), and it tells every phone or laptop on which the owner turned notifications on. Tapping the notification opens
// the ERP on Approvals. "key" gives the browser the public key it needs to turn notifications on; "test" sends one notification
// to the person asking, so they can see it works. The signing key is made here on first use and kept in push_keys, which only
// the server can read; nobody has to copy a key anywhere. Web push itself is RFC 8291 (aes128gcm) with VAPID (RFC 8292),
// done with the runtime's own Web Crypto.
import { createClient } from "jsr:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "content-type": "application/json" } });
const APP = "/al-swati-erp/";

const enc = new TextEncoder();
const b64u = (b: Uint8Array) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const unb64u = (s: string) => { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); };
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
async function hmac(key: Uint8Array, data: Uint8Array) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
}

// ── the server's signing key (VAPID) ──
let KEYS: { pub: string; priv: CryptoKey } | null = null;
async function vapid() {
  if (KEYS) return KEYS;
  let row: any = (await db.from("push_keys").select("public_key, private_jwk").eq("id", 1).maybeSingle()).data;
  if (!row) {
    const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const pub = b64u(new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey)));
    const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
    const ins = await db.from("push_keys").insert({ id: 1, public_key: pub, private_jwk: jwk });
    row = ins.error ? (await db.from("push_keys").select("public_key, private_jwk").eq("id", 1).single()).data : { public_key: pub, private_jwk: jwk };
  }
  const priv = await crypto.subtle.importKey("jwk", row.private_jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  KEYS = { pub: row.public_key, priv };
  return KEYS;
}
async function vapidHeader(endpoint: string) {
  const k = await vapid();
  const head = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "mailto:info@al-swaticontracting.com" })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k.priv, enc.encode(`${head}.${body}`)));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${k.pub}`;
}

// ── the message, encrypted for one browser (RFC 8291) ──
async function encrypt(sub: { p256dh: string; auth: string }, text: string) {
  const uaPub = unb64u(sub.p256dh), authSecret = unb64u(sub.auth);
  const as = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, as.privateKey, 256));
  const prkKey = await hmac(authSecret, shared);
  const ikm = (await hmac(prkKey, cat(enc.encode("WebPush: info\0"), uaPub, asPub, new Uint8Array([1])))).slice(0, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, cat(enc.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, cat(enc.encode("Content-Encoding: nonce\0"), new Uint8Array([1])))).slice(0, 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, cat(enc.encode(text), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([asPub.length]), asPub, ct);
}
async function sendTo(row: any, payload: Record<string, unknown>) {
  try {
    const r = await fetch(row.endpoint, {
      method: "POST",
      headers: { Authorization: await vapidHeader(row.endpoint), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "86400", Urgency: "high" },
      body: await encrypt(row, JSON.stringify(payload)),
    });
    if (r.status === 404 || r.status === 410) { await db.from("push_subscriptions").delete().eq("id", row.id); return "gone"; }
    if (r.ok) { await db.from("push_subscriptions").update({ last_ok: new Date().toISOString(), fails: 0 }).eq("id", row.id); return "ok"; }
    const why = `${r.status} ${(await r.text()).slice(0, 160)}`;
    await db.from("push_subscriptions").update({ fails: (row.fails || 0) + 1 }).eq("id", row.id);
    return why;
  } catch (e) { return "error " + String((e as Error)?.message || e).slice(0, 160); }
}
async function ownerRows() {
  const { data: admins } = await db.from("profiles").select("id").eq("role", "admin");
  const ids = (admins || []).map((x: any) => x.id);
  if (!ids.length) return [];
  return (await db.from("push_subscriptions").select("*").in("user_id", ids)).data || [];
}
const waitingCount = async () => (await db.from("agent_inbox").select("id", { count: "exact", head: true }).neq("kind", "request").eq("status", "waiting")).count || 0;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const b = await req.json().catch(() => ({}));
    if (b.action === "key") return json({ key: (await vapid()).pub });

    if (b.action === "inbox") { // one approval started waiting: tell the owner's phones, once
      if (!b.id) return json({ error: "id" }, 400);
      const { data: it } = await db.from("agent_inbox").update({ notified_at: new Date().toISOString() })
        .eq("id", b.id).neq("kind", "request").eq("status", "waiting").is("notified_at", null).select("id, title, area, source").maybeSingle();
      if (!it) return json({ skipped: true });
      const rows = await ownerRows();
      const n = await waitingCount();
      const payload = { title: n > 1 ? `${n} approvals waiting` : "Approval waiting", body: String(it.title || "Something waits for your yes").slice(0, 160), url: APP + "?go=inbox", go: "inbox", tag: "inbox-" + it.id, count: n };
      const sent = await Promise.all(rows.map((r: any) => sendTo(r, payload)));
      return json({ phones: rows.length, sent });
    }

    if (b.action === "test") { // one notification to the person asking, on their own devices
      const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: u } = await db.auth.getUser(token);
      if (!u?.user) return json({ error: "sign in" }, 401);
      const rows = (await db.from("push_subscriptions").select("*").eq("user_id", u.user.id)).data || [];
      const n = await waitingCount();
      const sent = await Promise.all(rows.map((r: any) => sendTo(r, { title: "Notifications are on", body: n ? `${n} approval${n > 1 ? "s" : ""} waiting. Tap to open.` : "When something waits for your yes, it shows here. Tap to open Approvals.", url: APP + "?go=inbox", go: "inbox", tag: "test", count: n })));
      return json({ phones: rows.length, sent });
    }
    return json({ error: "unknown action" }, 400);
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
