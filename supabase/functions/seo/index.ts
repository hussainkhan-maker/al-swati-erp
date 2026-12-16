// Edge Function "seo": the SEO autopilot for al-swaticontracting.com. It reports to the main agent (morning briefing).
//  • "tick"  (server clock, every morning; harmless to call more often): pulls Google Search Console numbers, works out which
//            searches are close to page 1, writes the weekly report, drafts one blog post a day from the week's 2 topics
//            (the owner reads it and presses Publish), and reminds about Google reviews for finished projects.
//  • "lead"  (public, from the website quote form): the request goes straight into Queries, source "website".
//  • "event" (public, from the website): counts WhatsApp / call / email clicks per page. No names are kept.
//  • "run"   (Super-Admin): run the tick now ({force:"weekly"} also redoes the weekly report and topics).
//  • "google_status" / "google_start" / "google_finish" / "google_disconnect" (Super-Admin): the owner's own "Sign in with Google"
//            for Search Console (reads Google's numbers, resubmits the sitemap), used when no service-account key exists (the
//            company's Google blocks those keys).
//  • "index_ping" (public, from the website build once GitHub Pages has published): tells IndexNow (Bing, Yandex and the other
//            IndexNow engines) about new or changed pages and resubmits the sitemap to Google Search Console.
//  • "index_reping" / "index_check" (Super-Admin, Growth): ping one page again; read Google's own index status (URL Inspection).
//  • "video_ideas" (Super-Admin, Growth → Videos): write video ideas now. The tick also writes 2 a week while fewer than 4 wait.
// Nothing is ever published or sent by itself: posts wait for Publish, review messages wait for the owner to send them.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info" };
const URL_ = Deno.env.get("SUPABASE_URL")!, ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const db = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const AR_WORDS = `In Arabic, cladding work is always called تركيب (تركيب حجر، تركيب رخام، تركيب جرانيت، تركيب بورسلان، تركيب واجهات حجر) - never تكسية or تكسيات, because Saudi clients search for تركيب. The company's Arabic name is "شركة السواتي للمقاولات".`;
const SITE = "https://al-swaticontracting.com";
const GSC_SITE = Deno.env.get("GSC_SITE") ?? "sc-domain:al-swaticontracting.com";
// The owner's own "Sign in with Google" (Search Console: read the numbers, resubmit the sitemap). The client id is public (it is in every sign-in link);
// the client secret lives only in the server's secrets (GOOGLE_OAUTH_SECRET); the renewable sign-in sits in the locked table google_link.
const G_CLIENT = Deno.env.get("GOOGLE_OAUTH_CLIENT_ID") ?? "479124517333-jc3h1mj0gr1hstpkf8aorg2jof0efa04.apps.googleusercontent.com";
const G_SECRET = Deno.env.get("GOOGLE_OAUTH_SECRET") ?? "";
const APP_URL = "https://hussainkhan-maker.github.io/al-swati-erp/";
const G_SCOPE = "openid email https://www.googleapis.com/auth/webmasters"; // read + resubmit the sitemap (older sign-ins can only read)
const REVIEW_LINK = "https://search.google.com/local/writereview?placeid=ChIJAZHiKg0cOaoRQl8W3DNsZ9I";
const GEMINI_KEY = Deno.env.get("GEMINI_API_KEY") ?? "";
const FAST = Deno.env.get("AI_MODEL_FAST") ?? "claude-haiku-5-5";
// Free Gemini (with Google Search) when it is set up, else the cheap Claude model. AI_MODEL_SEO can choose another.
const SEO_MODEL = Deno.env.get("AI_MODEL_SEO") ?? (FAST.startsWith("gemini") ? FAST : "claude-haiku-5-5");
const MAX_WAITING_DRAFTS = 4; // the owner has not read these yet: stop writing more until he does
const MOVE_MIN_IMPR = 10; // a page must be seen this often for a search in both 28-day spans before its rise or fall is reported

type Item = { level: "bad" | "warn"; text: string };
const H = 3600e3, D = 864e5;
const riyadhDay = (t = Date.now()) => new Date(t + 3 * H).toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * D).toISOString().slice(0, 10);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const sha256 = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
const clean = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u0008\u000b-\u001f]/g, "").trim().slice(0, n);
// Brand book (13 Dec 2026): no exclamation marks in titles. "لا تغسله بالفلاش! الغلط والصح" becomes "لا تغسله بالفلاش، الغلط والصح" (Inspector, 16 Dec 2026).
const noBang = (s: string) => String(s ?? "").replace(/\s*[!\uFF01]+(?=\s*(\||$))/g, "")
  .replace(/(\S)?\s*[!\uFF01]+\s*/g, (_m: string, p?: string) => (p ?? "") + (/[\u0600-\u06FF]/.test(p || "") ? "، " : ", ")).trim();
const r1 = (n: number) => Math.round(n * 10) / 10;
const pct = (a: number, b: number) => (b ? Math.round(((a - b) / b) * 100) : null);

async function getState(): Promise<any> {
  const { data } = await db.from("preferences").select("value").eq("key", "seo_state").maybeSingle();
  return (data?.value as any) || {};
}
async function saveState(s: any) {
  const { error } = await db.from("preferences").upsert({ key: "seo_state", value: s, updated_at: new Date().toISOString() });
  if (error) throw new Error("save: " + error.message);
}

// ───────── AI: Gemini first (free), Claude Haiku if Gemini is busy or not set up ─────────
async function write(task: string, prompt: string, o: { max?: number; search?: boolean } = {}): Promise<string> {
  const system = "You work for Al-Swati Contracting, a contractor for natural stone, marble, granite and porcelain cladding of facades and walls, installed with mechanical (dry-fix) fixing systems, in Riyadh, Saudi Arabia (website al-swaticontracting.com, English and Arabic). The company does NOT do flooring, floor tiles or paving: never write about them as its work. Never invent facts about the company.";
  const log = (model: string, i: number, out: number) => db.from("ai_usage").insert({ task: "seo_" + task, model, input_tokens: i || 0, output_tokens: out || 0 }).then(() => {}, () => {});
  if (GEMINI_KEY && SEO_MODEL.startsWith("gemini")) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${SEO_MODEL}:generateContent`, {
          method: "POST", signal: AbortSignal.timeout(90000),
          headers: { "x-goog-api-key": GEMINI_KEY, "content-type": "application/json" },
          body: JSON.stringify({ system_instruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: prompt }] }],
            ...(o.search ? { tools: [{ google_search: {} }] } : {}), generationConfig: { maxOutputTokens: Math.max(o.max ?? 2000, 8192) } }),
        });
        if (r.ok) {
          const j = await r.json(), u = j.usageMetadata || {};
          await log(SEO_MODEL, u.promptTokenCount, (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0));
          const text = (j.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("").trim();
          if (text) return text;
        } else if (![429, 500, 503].includes(r.status)) { console.error("Gemini", r.status, (await r.text()).slice(0, 200)); break; }
      } catch (e) { console.error("Gemini failed:", e); }
      await sleep(2000);
    }
  }
  const model = SEO_MODEL.startsWith("gemini") ? "claude-haiku-5-5" : SEO_MODEL;
  const call = (noThink: boolean) => fetch("https://api.anthropic.com/v1/messages", {
    method: "POST", headers: { "x-api-key": Deno.env.get("ANTHROPIC_API_KEY")!, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model, max_tokens: o.max ?? 2000, system, messages: [{ role: "user", content: prompt }], ...(noThink ? { thinking: { type: "disabled" } } : {}) }),
  });
  let r = await call(true);
  if (r.status === 400 && /thinking/i.test(await r.clone().text())) r = await call(false);
  if (!r.ok) throw new Error(`AI ${r.status}: ${(await r.text()).slice(0, 200)}`);
  const j = await r.json();
  await log(model, j.usage?.input_tokens, j.usage?.output_tokens);
  return (j.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join("").trim();
}
function asJson(t: string) {
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/), s = fence ? fence[1] : t.slice(t.indexOf("{"));
  return JSON.parse(s.slice(0, s.lastIndexOf("}") + 1));
}

// ───────── Google Search Console (a service-account key if one exists, else the owner's own Google sign-in) ─────────
async function googleToken(write = false): Promise<string | null> {
  const raw = Deno.env.get("GOOGLE_SERVICE_ACCOUNT");
  if (!raw) return ownerToken();
  const sa = JSON.parse(raw), now = Math.floor(Date.now() / 1000);
  const enc = (o: unknown) => b64url(new TextEncoder().encode(JSON.stringify(o)));
  const unsigned = enc({ alg: "RS256", typ: "JWT" }) + "." + enc({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/webmasters" + (write ? "" : ".readonly"), aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 });
  const der = Uint8Array.from(atob(String(sa.private_key).replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: unsigned + "." + b64url(sig) }) });
  if (!r.ok) throw new Error("Google sign-in " + r.status + ": " + (await r.text()).slice(0, 160));
  return (await r.json()).access_token;
}
const gLink = async () => (await db.from("google_link").select("*").eq("id", 1).maybeSingle()).data || null;
const saveGLink = async (patch: Record<string, unknown>) => { await db.from("google_link").upsert({ id: 1, ...patch, updated_at: new Date().toISOString() }); };
async function gTokenCall(params: Record<string, string>) {
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: G_CLIENT, client_secret: G_SECRET, ...params }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("Google sign-in " + r.status + ": " + String(j.error_description || j.error || "").slice(0, 160));
  return j;
}
/** The owner's Google sign-in, renewed for each run. ownerScope: what he allowed (a sign-in from before 25 Nov 2026 can only read). */
let ownerScope = "";
const canWrite = () => !!Deno.env.get("GOOGLE_SERVICE_ACCOUNT") || /(^|\s)https:\/\/www\.googleapis\.com\/auth\/webmasters(\s|$)/.test(ownerScope);
async function ownerToken(): Promise<string | null> {
  const L = await gLink();
  if (!L?.refresh_token || !G_SECRET) return null;
  try { const j = await gTokenCall({ grant_type: "refresh_token", refresh_token: L.refresh_token }); ownerScope = String(j.scope || ""); return j.access_token; }
  catch (e) { await saveGLink({ last_error: String((e as Error).message).slice(0, 300) }); throw e; }
}
async function googleStart() {
  if (!G_SECRET) throw new Error("One step is left: the Google client secret must be saved in Supabase (Edge Functions → Secrets → GOOGLE_OAUTH_SECRET).");
  const state = "g." + b64url(crypto.getRandomValues(new Uint8Array(16))), verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  await saveGLink({ pkce: JSON.stringify({ state, verifier }), pkce_expires: new Date(Date.now() + 15 * 60e3).toISOString() });
  const q = new URLSearchParams({ client_id: G_CLIENT, redirect_uri: APP_URL, response_type: "code", scope: G_SCOPE, state, code_challenge: challenge,
    code_challenge_method: "S256", access_type: "offline", prompt: "consent" });
  return { url: "https://accounts.google.com/o/oauth2/v2/auth?" + q };
}
async function googleFinish(p: any) {
  if (p.error) throw new Error("Google: " + clean(p.error_description || p.error, 200));
  const L = await gLink(), k = L?.pkce ? JSON.parse(L.pkce) : null;
  if (!k || k.state !== p.state || !L?.pkce_expires || Date.parse(L.pkce_expires) < Date.now()) throw new Error('This Google sign-in has expired. Press "Sign in with Google" again.');
  const j = await gTokenCall({ grant_type: "authorization_code", code: clean(p.code, 2000), code_verifier: k.verifier, redirect_uri: APP_URL });
  if (!j.refresh_token) throw new Error('Google did not give a lasting sign-in. Press "Sign in with Google" again.');
  let account = "";
  try { const x = String(j.id_token).split(".")[1].replace(/-/g, "+").replace(/_/g, "/"); account = JSON.parse(atob(x + "===".slice((x.length + 3) % 4))).email || ""; } catch { /* no email in the answer */ }
  const r = await fetch(`https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(GSC_SITE)}`, { headers: { authorization: "Bearer " + j.access_token } });
  if (!r.ok) throw new Error(`${account || "This Google account"} cannot open ${GSC_SITE.replace("sc-domain:", "")} in Search Console. Sign in with the account that has it.`);
  await saveGLink({ account, refresh_token: j.refresh_token, pkce: null, pkce_expires: null, connected_at: new Date().toISOString(), last_error: null });
  return { done: true, account };
}
type GRow = { keys: string[]; clicks: number; impressions: number; position: number };
async function gsc(token: string, body: unknown): Promise<GRow[]> {
  const r = await fetch(`https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(GSC_SITE)}/searchAnalytics/query`, {
    method: "POST", headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error("Search Console " + r.status + ": " + (await r.text()).slice(0, 160));
  return (await r.json()).rows || [];
}
/** Brings in the last days (the first time: 4 months). Google keeps changing the newest 2-3 days, so they are fetched again. */
async function pull(s: any): Promise<number> {
  const token = await googleToken();
  if (!token) { s.google = { linked: false }; return 0; }
  const from = s.last_pull ? daysAgo(7) : daysAgo(120), to = daysAgo(0);
  const [rows, days] = await Promise.all([
    gsc(token, { startDate: from, endDate: to, dimensions: ["date", "query", "page"], rowLimit: 25000, dataState: "all" }),
    gsc(token, { startDate: from, endDate: to, dimensions: ["date"], rowLimit: 500, dataState: "all" }),
  ]);
  for (let i = 0; i < rows.length; i += 1000) {
    const { error } = await db.from("seo_rows").upsert(rows.slice(i, i + 1000).map((r) => ({ day: r.keys[0], query: r.keys[1].slice(0, 300), page: r.keys[2].slice(0, 300), clicks: r.clicks, impressions: r.impressions, position: Math.round(r.position * 100) / 100 })));
    if (error) throw new Error("seo_rows: " + error.message);
  }
  if (days.length) {
    const { error } = await db.from("seo_days").upsert(days.map((r) => ({ day: r.keys[0], clicks: r.clicks, impressions: r.impressions, position: Math.round(r.position * 100) / 100 })));
    if (error) throw new Error("seo_days: " + error.message);
  }
  s.google = { linked: true };
  s.last_pull = new Date().toISOString();
  return rows.length;
}

// ───────── The numbers the agent works from (last 28 days against the 28 before) ─────────
async function all(table: string, cols: string, since: string, dayCol = "day") {
  const out: any[] = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await db.from(table).select(cols).gte(dayCol, since).order(dayCol).range(i, i + 999);
    if (error) throw new Error(table + ": " + error.message);
    out.push(...(data || []));
    if (!data || data.length < 1000) return out;
  }
}
async function analyse() {
  const cut = daysAgo(28), short = (u: string) => u.replace(SITE, "") || "/";
  const [rows, days, ev] = await Promise.all([
    all("seo_rows", "day, query, page, clicks, impressions, position", daysAgo(56)),
    all("seo_days", "day, clicks, impressions, position", daysAgo(56)),
    all("web_events", "at, kind, page, ref", new Date(Date.now() - 28 * D).toISOString(), "at"),
  ]);
  type Seen = { i: number; p: number }; // impressions, and position × impressions
  type Agg = Seen & { c: number; pages: Record<string, Seen> };
  const now: Record<string, Agg> = {}, before: Record<string, Agg> = {}, pages: Record<string, { c: number; i: number }> = {};
  for (const r of rows) {
    const m = r.day >= cut ? now : before, a = (m[r.query] ??= { c: 0, i: 0, p: 0, pages: {} }), g = (a.pages[r.page] ??= { i: 0, p: 0 });
    a.c += r.clicks; a.i += r.impressions; a.p += Number(r.position) * r.impressions; g.i += r.impressions; g.p += Number(r.position) * r.impressions;
    if (r.day >= cut) { const pg = (pages[short(r.page)] ??= { c: 0, i: 0 }); pg.c += r.clicks; pg.i += r.impressions; }
  }
  const pos = (a?: Seen) => (a && a.i ? r1(a.p / a.i) : null);
  const mainPage = (a: Agg) => Object.entries(a.pages).sort((x, y) => y[1].i - x[1].i)[0]?.[0] || "";
  // Every search: how often Google showed us for it (any page), and the position of the page it shows most. An average over
  // several of our pages says little (it moves whenever Google tries another page). The earlier position only when that
  // page was seen often enough then, so a single showing is never read as where we stood.
  const list = Object.entries(now).map(([q, a]) => {
    const p = mainPage(a), n = a.pages[p], b = before[q]?.pages[p];
    return { q, clicks: a.c, impr: a.i, pos: pos(n)!, was: b && b.i >= MOVE_MIN_IMPR && n.i >= MOVE_MIN_IMPR ? pos(b) : null, page: short(p) };
  });
  // Rising and falling: the same page, compared with itself, and only with enough data on both sides. A search seen once or
  // twice in the earlier 28 days has no real position to compare with, and an average over several of the company's pages
  // moves whenever Google tries another page for that search, though no page went down.
  const moves = Object.entries(now).flatMap(([q, a]) => {
    const p = mainPage(a), n = a.pages[p], b = before[q]?.pages[p];
    if (!b || n.i < MOVE_MIN_IMPR || b.i < MOVE_MIN_IMPR) return [];
    return [{ q, clicks: a.c, impr: n.i, impr_before: b.i, pos: pos(n)!, was: pos(b)!, page: short(p) }];
  });
  const sum = (xs: any[], k: string) => xs.reduce((t, x) => t + Number(x[k] || 0), 0);
  const dn = days.filter((x) => x.day >= cut), db4 = days.filter((x) => x.day < cut);
  const avgPos = (xs: any[]) => { const i = sum(xs, "impressions"); return i ? r1(xs.reduce((t, x) => t + Number(x.position) * x.impressions, 0) / i) : null; };
  const recent = ev.filter((e) => Date.parse(e.at) > Date.now() - 7 * D);
  const count = (xs: any[], k: string) => xs.reduce((m: Record<string, number>, x) => { m[x[k] || "?"] = (m[x[k] || "?"] || 0) + 1; return m; }, {});
  return {
    at: new Date().toISOString(),
    totals: { clicks: sum(dn, "clicks"), impressions: sum(dn, "impressions"), position: avgPos(dn),
      clicks_before: sum(db4, "clicks"), impressions_before: sum(db4, "impressions"), position_before: avgPos(db4), days: dn.length },
    striking: list.filter((x) => x.pos >= 4 && x.pos <= 30 && x.impr >= 3).sort((a, b) => b.impr - a.impr).slice(0, 12),
    top: [...list].sort((a, b) => b.clicks - a.clicks || b.impr - a.impr).slice(0, 10),
    up: moves.filter((x) => x.was - x.pos >= 3).sort((a, b) => (b.was - b.pos) - (a.was - a.pos)).slice(0, 5),
    down: moves.filter((x) => x.pos - x.was >= 3).sort((a, b) => (b.pos - b.was) - (a.pos - a.was)).slice(0, 5),
    pages: Object.entries(pages).map(([p, g]) => ({ p, clicks: g.c, impr: g.i })).sort((a, b) => b.clicks - a.clicks || b.impr - a.impr).slice(0, 8),
    web: { week: count(recent, "kind"), month: count(ev, "kind"), by_page: Object.entries(count(ev, "page")).sort((a, b) => b[1] - a[1]).slice(0, 6), by_ref: count(ev, "ref") },
  };
}

async function sitemap(): Promise<string[]> {
  try { const t = await (await fetch(SITE + "/sitemap.xml", { signal: AbortSignal.timeout(8000) })).text(); return [...t.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]); }
  catch { return []; }
}
async function profile() {
  const { data } = await db.from("preferences").select("value").eq("key", "company_profile").maybeSingle();
  return { name: "Al-Swati Contracting", phone: "+966 51 182 6313 (call / WhatsApp)", website: SITE, ...((data?.value as any) || {}), email: "info@al-swaticontracting.com" }; // the public address, always
}
/** The owner's rules from the agents' handbook ("Company claims", "Engineering wording"), read on every run. */
async function ownerRules(): Promise<string> {
  const { data } = await db.from("preferences").select("value").eq("key", "agents_handbook").maybeSingle();
  const t = String((data?.value as any)?.text || "");
  const block = (h: string) => { const i = t.indexOf("\n## " + h); if (i < 0) return ""; const j = t.indexOf("\n## ", i + 4); return t.slice(i + 1, j < 0 ? undefined : j).trim(); };
  return [block("Company claims"), block("Engineering wording")].filter(Boolean).join("\n\n");
}
// Words that say nothing about the topic (and the city, which every page has)
const STOP = new Set(["the", "and", "for", "with", "how", "what", "which", "riyadh", "saudi", "arabia", "في", "من", "على", "الى", "إلى", "عن", "ما", "كيف", "هل", "مع", "الرياض", "السعودية"]);
const words = (t: string) => String(t || "").toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]+/gu, " ").split(" ")
  .map((w) => w.replace(/^(ال|وال|بال)(?=\p{L}{3})/u, "")).filter((w) => w.length > 2 && !STOP.has(w));
/** The published article (same language, not a district or project page) that already answers this search, if any: the
 *  search is close to its title, its main search phrase (first keyword) or the search it was written for. */
function sameTopic(live: any[], q: string, ar: boolean) {
  const want = new Set(words(q));
  if (want.size < 2) return null;
  let best: any = null, top = 0;
  for (const p of live) {
    if ((p.lang === "ar") !== ar || p.area || p.target_path || p.revision_of) continue;
    for (const phrase of [p.title, p.keywords?.[0], p.boost_query].filter(Boolean)) {
      const have = new Set(words(phrase)), hit = [...want].filter((w) => have.has(w)).length;
      const score = hit / new Set([...want, ...have]).size; // overlap of the two word sets
      if (hit >= 2 && score > top) { top = score; best = p; }
    }
  }
  return top >= 0.6 ? best : null;
}


/** Weekly: the report for the owner and the 2 blog topics (1 English, 1 Arabic) taken from real searches. */
async function weekly(s: any) {
  const a = s.summary, urls = await sitemap();
  const { data: posts } = await db.from("blog_posts").select("title, lang, keywords").order("created_at", { ascending: false }).limit(60);
  // What the main agent learned from our own measured results, and this month's targets (preferences.learning_state)
  const { data: lsRow } = await db.from("preferences").select("value").eq("key", "learning_state").maybeSingle();
  const ls: any = lsRow?.value || {};
  const lessons = ((ls.lessons || []) as any[]).map((x) => `- [${x.strength}] ${x.en}`).join("\n");
  const targets = ls.plan?.targets ? JSON.stringify(ls.plan.targets.map((t: any) => ({ metric: t.metric, q: t.q, goal: t.goal }))) : "";
  const out = asJson(await write("weekly", `${s.google?.linked && a?.totals?.days ? "Google Search Console for al-swaticontracting.com:" : "Google Search Console is NOT linked to the ERP yet: there are NO Google numbers. Never write 0 clicks or 0 impressions; say in one line that Google numbers start once it is linked, and ignore the empty Google lines below:"}
Last 28 days vs the 28 days before: ${JSON.stringify(a?.totals || {})}
Searches close to page 1 (average position 4-30): ${JSON.stringify(a?.striking || [])}
Rising: ${JSON.stringify(a?.up || [])} Falling: ${JSON.stringify(a?.down || [])}
Pages with most clicks: ${JSON.stringify(a?.pages || [])}
Website quote-form leads and WhatsApp/call/email clicks (last 7 days, last 28 days): ${JSON.stringify(a?.web || {})}
Pages already on the website: ${urls.join(" ").slice(0, 3000)}
Blog posts already written: ${JSON.stringify((posts || []).map((p: any) => p.title)).slice(0, 2500)}
${lessons ? "Lessons from our own measured results (follow the strong ones when you choose the topics):\n" + lessons + "\n" : ""}${targets ? "This month's targets (a topic that serves one is better): " + targets + "\n" : ""}
1) Write the owner's weekly SEO report in ROMAN URDU (Urdu written in English letters, like \"Is hafte Google par 12 clicks aaye, pichle mahine se 3 zyada\"), never in English sentences. Numbers as digits, at most 5 short lines: how the website did (clicks, impressions, average position, change), the 2-3 searches closest to page 1, website leads, and the 2 blog drafts you will write this week. Do not promise any other work. Use only the numbers above.
2) Choose exactly 2 new blog topics, 1 English and 1 Arabic, that target real searches above (prefer phrases with impressions at position 5-30) and are not already covered by a page or post (a topic whose main search an existing page or post already answers is NOT new: pick another). For the Arabic topic prefer a question people type (كم سعر، كيف، ما هو، ما الفرق، هل) - AI assistants and Google answer those from pages that answer them directly. With no data yet, choose phrases clients in Riyadh really type when they need a stone, marble, granite or porcelain cladding contractor (facades and walls, mechanical dry-fix fixing). Every topic must be about cladding of facades or walls with natural stone, marble, granite or porcelain, or about mechanical (dry-fix) fixing - never about flooring, floor tiles, paving, stairs or countertops, even if such searches appear above. Practical and useful, never clickbait.
Return JSON only: {"report":"<lines separated by \\n>","topics":[{"title":"","lang":"en|ar","keyword":"<main search phrase>","why":"<one line, Roman Urdu>"}]}`, { max: 1500 }));
  s.report = { at: new Date().toISOString(), text: String(out.report || "").slice(0, 1200) };
  s.queue = (out.topics || []).filter((t: any) => t?.title).slice(0, 2).map((t: any) => ({ title: clean(t.title, 120), lang: t.lang === "ar" ? "ar" : "en", keyword: clean(t.keyword || t.title, 100), why: clean(t.why, 200) }));
  s.last_week = new Date().toISOString();
}

/** One blog draft from the queue. It stays a Draft until the owner reads it and presses Publish in Growth. */
async function draftOne(s: any) {
  const t = s.queue?.[0];
  if (!t) return null;
  // never a second page on the same search: a topic that a published article already answers is dropped
  const { data: live } = await db.from("blog_posts").select("title, slug, lang, keywords, boost_query, area, target_path, revision_of").in("status", ["Published", "Draft"]);
  const dup = sameTopic(live || [], t.keyword || t.title, t.lang === "ar") || sameTopic(live || [], t.title, t.lang === "ar");
  if (dup) { s.queue = s.queue.slice(1); return "skipped (already covered by: " + dup.title + ")"; }
  const urls = (await sitemap()).filter((u) => (t.lang === "ar") === u.includes("/ar/") || (t.lang === "ar" && /\/ar$/.test(u)));
  const p = await profile(), rules = await ownerRules();
  const txt = await write("blog", `Write a helpful blog post in ${t.lang === "ar" ? "Arabic (Modern Standard Arabic, natural for Saudi readers)" : "English"} for the website of this company.
Company facts (the ONLY facts you may state about the company; never invent projects, clients, years, numbers, certificates, awards or prices): ${JSON.stringify(p)}
Topic: "${t.title}". Main search phrase (people really search this on Google): "${t.keyword}".
${rules ? "OWNER'S RULES (they beat everything else here):\n" + rules + "\n" : ""}${t.lang === "ar" ? "Arabic terms, exactly: دبابيس PEN، زوايا Up-Down، مجاري C-Channel، نظام Kerf، مرساة Undercut. Links go to the Arabic pages (/ar/...).\n" : ""}Rules: stay on cladding of facades and walls and its mechanical fixing; never present flooring, floor tiles or paving as the company's work. Begin the post with a direct answer to the main search in 2 sentences (no heading before it): Google and AI assistants quote that opening. Before the closing contact section, add a section "## Frequently asked questions" (in an Arabic post: "## الأسئلة الشائعة") with 3-4 questions clients really ask about this topic, each written as "### <question>" followed by a 1-3 sentence answer that repeats only facts from the article (the website turns this section into FAQ data for Google). 700-1000 words, clear headings (##), short paragraphs, practical advice for Saudi conditions (heat, sand, Saudi Building Code where relevant - only say what you are sure of; if you mention a standard or figure, check it with search). Use the search phrase naturally in the title, the first paragraph and one heading; no keyword stuffing. Where it truly helps the reader, link 2-3 of these pages of the company website as markdown links with the exact URL: ${urls.slice(0, 40).join(" ")}. End with a short, honest call to contact the company with the phone/WhatsApp and email above. Plain, human tone; no hype words like "best", "No. 1", "leading".
Answer in exactly this format and nothing else:
TITLE: <max 60 characters>
SLUG: <latin lowercase words with dashes, in English even for Arabic posts>
META: <max 155 characters>
KEYWORDS: <3-6 search phrases, comma separated>
---
<the post in markdown>`, { max: 6000, search: true });
  const head = (k: string) => ((txt.match(new RegExp("^[*#\\s]*" + k + "[*\\s]*:[*\\s]*(.+)$", "mi")) || [])[1] || "").replace(/\*+$/, "").trim();
  const body = txt.split(/^---\s*$/m).slice(1).join("---").replace(/<\/?cite[^>]*>/gi, "").trim(); // web-search citation tags out
  if (body.split(/\s+/).length < 300) throw new Error("The AI's post was too short; it will try again tomorrow.");
  let slug = (head("SLUG") || t.keyword).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 70) || "post-" + Date.now().toString(36);
  if (t.lang === "ar") slug = slug.replace(/-ar$/, "").slice(0, 67) + "-ar"; // Arabic page /ar/blog/<name>/, its English twin later /blog/<name>/
  const { data: same } = await db.from("blog_posts").select("id").eq("slug", slug).maybeSingle();
  if (same) slug = slug.replace(/-ar$/, "") + "-" + Date.now().toString(36).slice(-4) + (t.lang === "ar" ? "-ar" : "");
  const { error } = await db.from("blog_posts").insert({ slug, lang: t.lang, title: (head("TITLE") || t.title).slice(0, 90), meta_description: head("META").slice(0, 170),
    keywords: (head("KEYWORDS") || t.keyword).split(/[,،]/).map((k: string) => k.trim()).filter(Boolean).slice(0, 8), body, status: "Draft", source: "autopilot" });
  if (error) throw new Error("blog_posts: " + error.message);
  s.queue = s.queue.slice(1);
  s.last_draft = new Date().toISOString();
  return t.title;
}

/** Google reviews: when a project is closed, the owner gets a ready message for the client (he sends it himself). */
async function reviews(s: any, items: Item[]) {
  const { data: closed } = await db.from("projects").select("id, name, client").eq("status", "closed");
  const seen = (s.reviews ??= {}), first = !s.reviews_started;
  const msgs: any[] = [];
  for (const p of closed || []) {
    if (!seen[p.id]) seen[p.id] = new Date().toISOString();
    if (first || Date.now() - Date.parse(seen[p.id]) < 14 * D) msgs.push({ project: p.name, client: p.client || "",
      en: `Thank you for choosing Al-Swati Contracting for ${p.name}. If you are happy with our work, a short Google review would help us a lot: ${REVIEW_LINK}`,
      ar: `شكراً لاختياركم السواتي للمقاولات لمشروع ${p.name}. إذا كنتم راضين عن عملنا، يسعدنا تقييمكم على جوجل: ${REVIEW_LINK}` });
  }
  const fresh = (closed || []).filter((p: any) => Date.now() - Date.parse(seen[p.id]) < 3 * D && !first);
  fresh.forEach((p: any) => items.push({ level: "warn", text: `Project "${p.name}" band hua: ${p.client || "client"} se Google review maangein (Growth → SEO mein message tayyar hai)` }));
  if (first && msgs.length) items.push({ level: "warn", text: `${msgs.length} band projects ke clients se Google review maangein - abhi 0 reviews hain (Growth → SEO mein messages tayyar hain)` });
  s.reviews_started = true;
  s.review_msgs = msgs.slice(0, 20);
}

// ───────── Videos (TikTok, YouTube Shorts, Instagram Reels): ideas with script and captions; the owner posts them himself ─────────
const MIN_VIDEO_IDEAS = 4;
// Fixer 13 Dec 2026 (manager's ticket 9c448e5a): the two weekly ideas of 12 Dec broke the Company claims (stainless-only Up-Down
// angles, a "certified" warranty, aluminium rails), had English keywords, invented hashtags and were both fixing-system topics.
// The prompt now carries the handbook blocks word for word, and every idea is checked in code before it is saved.
const SERIES: Record<string, { ar: string; en: string; what: string }> = {
  A: { ar: "كيف ينركّب؟", en: "How it's fixed", what: "one fixing system explained (at most 1 in every 4 videos)" },
  B: { ar: "غلطة شائعة", en: "Common mistake", what: "a common mistake and the right way" },
  C: { ar: "قبل ما تستلم", en: "Before you accept", what: "what to check or ask, care" },
  D: { ar: "اختار حجرك", en: "Pick your stone", what: "stone and colour choice" },
  E: { ar: "صح ولا خطأ؟", en: "True or false?", what: "a common belief and the true answer" },
};
/** Words the Company claims forbid in a video idea (the idea is dropped, never "corrected" with another claim). */
const BANNED: RegExp[] = [
  /ضمان|warrant|guarantee/i,                                   // warranty: the exact wording is for pages, not for generated videos
  /certif|approved by|accredit|licen[cs]|registered|معتمد|مرخص|موثق|شهادة/i,
  /\b30\s*(years|سنة|عام)|founded|established|تأسس/i,
  /\b(304|316)\b|\b\d+\s*(mm|ملم|مم)\s*(anchor|bolt|انكر|برغي)/i,
  /alumin(i)?um|سكك|سكة|ألومنيوم|ألمنيوم|الومنيوم|المنيوم/i,
  /\b05\d{8}\b|\b0\s?5\d(\s?\d){7}\b/,                    // a phone number not written as +966 51 182 6313
  /تكسي|مكسو|السواطي/,
  /الأفضل|رقم 1|الأرخص|لا مثيل/,
];
const ARABIC = /[؀-ۿ]/;
async function videoIdeas(n: number, source: "weekly" | "manual", s: any): Promise<number> {
  const { price_table, ...p } = await profile(); // prices change: never in a video
  const { data: hb } = await db.from("preferences").select("value").eq("key", "agents_handbook").maybeSingle();
  const t = String((hb?.value as any)?.text || "");
  const block = (h: string) => { const i = t.indexOf("\n## " + h); if (i < 0) return ""; const j = t.indexOf("\n## ", i + 4); return t.slice(i + 1, j < 0 ? undefined : j).trim(); };
  const rules = ["Company claims", "Engineering wording", "Videos (owner's decision", "Videos: five series", "Search words, titles and hashtags"].map(block).filter(Boolean).join("\n\n");
  if (!rules.includes("Company claims")) throw new Error("handbook not readable: no video ideas without the Company claims");
  const { data: tags } = await db.from("video_hashtags").select("tag, grp").in("status", ["active", "test"]);
  const bank = new Set((tags || []).map((x: any) => String(x.tag).trim()));
  if (!bank.size) throw new Error("hashtag bank is empty: no video ideas");
  const { data: cases } = await db.from("blog_posts").select("title, meta_description").eq("status", "Published").eq("lang", "en").not("area", "is", null).filter("area->>type", "eq", "case").limit(20);
  const { data: old } = await db.from("video_ideas").select("title_en, keyword, why, plan, status").neq("status", "skipped").order("created_at", { ascending: false }).limit(40);
  const seriesOf = (o: any) => { const w = String(o?.why || ""), m = w.match(/^Series ([A-E])\b/); if (m) return m[1];
    const ar = String(o?.plan?.series?.ar || ""); return Object.keys(SERIES).find((k) => ar && SERIES[k].ar === ar) || ""; };
  const recent = (old || []).slice(0, 3).map(seriesOf);
  const allowed = Object.keys(SERIES).filter((k) => !recent.slice(0, 2).includes(k) && !(k === "A" && recent.includes("A")));
  const searches = (s?.summary?.striking || []).filter((x: any) => ARABIC.test(String(x?.q || "")));
  const out = asJson(await write("video_ideas", `${AR_WORDS}
Plan ${n} short vertical video ideas for this company. These rules from the owner's handbook beat everything else, word for word:
${rules}

Company facts (the ONLY facts you may state; never invent projects, clients, numbers, prices, awards or guarantees): ${JSON.stringify(p).slice(0, 2500)}
Ideas come from the company's published case studies (one real lesson each; never show or name the project, its client or developer): ${JSON.stringify(cases || []).slice(0, 2500)}
Arabic searches people in Saudi Arabia type on Google (close to page 1): ${JSON.stringify(searches).slice(0, 1200)}
Videos already planned or made (do not repeat them): ${JSON.stringify((old || []).map((o: any) => o.title_en)).slice(0, 1500)}
Series you may use now (each idea a different one): ${allowed.map((k) => `${k} «${SERIES[k].ar}» = ${SERIES[k].what}`).join("; ")}.
Do not mention any warranty, certificate, approval, steel grade, anchor or bolt size, or prices. The videos are drawn in code (no AI pictures): "visual" says what the drawing shows.
"keyword" = one exact ARABIC phrase people type into Google (from the searches above when one fits); youtube_title and the first line of tiktok_caption start with it word for word. No exclamation marks (!) in title_ar, title_en or youtube_title (Brand book).
Hashtags: 5-8, ONLY from this bank, copied exactly: ${[...bank].join(" ")}
Text on screen short (at most 7 words a line) in Saudi spoken Arabic, with English under it. Stay on facades and walls (stone, marble, granite, porcelain), never flooring.
"why" starts with "Series <letter> «<label>»." then one line in Roman Urdu: which search or client question this video answers.
Return JSON only: {"videos":[{"series":"A|B|C|D|E","kind":"tips","keyword":"","why":"","title_ar":"","title_en":"","hook_ar":"","hook_en":"","scenes":[{"sec":"0-3","visual":"","ar":"","en":""}],"voice_ar":"<Saudi Arabic, 40-70 words>","voice_en":"<English, 40-70 words>","tiktok_caption":"","youtube_title":"","youtube_description":"","youtube_tags":"","hashtags":""}]}`, { max: 7000 }));
  const used = new Set<string>(), dropped: string[] = [];
  const rows = (out.videos || []).filter((v: any) => v && (v.title_en || v.title_ar)).map((v: any) => {
    const ser = String(v.series || "").trim().toUpperCase();
    const all = JSON.stringify(v);
    const why = (m: string) => { dropped.push(`${clean(v.title_en, 60)}: ${m}`); return null; };
    if (!allowed.includes(ser) || used.has(ser)) return why("series " + (ser || "?") + " not allowed now");
    const bad = BANNED.find((r) => r.test(all)); if (bad) return why("breaks the Company claims (" + bad.source.slice(0, 30) + ")");
    if (/stainless|ستانلس|ستانليس/i.test(all) && !/galvan|مجلفن/i.test(all)) return why("stainless-only fixing");
    if (!ARABIC.test(String(v.keyword || ""))) return why("keyword is not Arabic");
    const hs = String(v.hashtags || "").split(/\s+/).filter((h) => bank.has(h));
    if (hs.length < 3) return why("hashtags not from the bank");
    used.add(ser);
    return {
      source, status: "idea", kind: "tips",
      keyword: clean(v.keyword, 120), why: clean(`Series ${ser} «${SERIES[ser].ar}». ` + String(v.why || "").replace(/^Series [A-E][^.]*\.\s*/, ""), 300),
      title_ar: noBang(clean(v.title_ar, 200)), title_en: noBang(clean(v.title_en, 200)), hook_ar: clean(v.hook_ar, 200), hook_en: clean(v.hook_en, 200),
      scenes: (Array.isArray(v.scenes) ? v.scenes : []).slice(0, 8).map((x: any) => ({ sec: clean(x?.sec, 12), visual: clean(x?.visual, 300), ar: clean(x?.ar, 200), en: clean(x?.en, 200) })),
      voice_ar: clean(v.voice_ar, 1500), voice_en: clean(v.voice_en, 1500), shots: "",
      tiktok_caption: clean(v.tiktok_caption, 2200), youtube_title: noBang(clean(v.youtube_title, 100)), youtube_description: clean(v.youtube_description, 3000),
      youtube_tags: clean(v.youtube_tags, 500), hashtags: [...new Set(hs)].slice(0, 8).join(" "),
    };
  }).filter(Boolean).slice(0, n);
  if (dropped.length) s.video_ideas_dropped = { at: new Date().toISOString(), dropped };
  if (!rows.length) throw new Error("no video idea passed the handbook check" + (dropped.length ? ": " + dropped.join("; ").slice(0, 200) : ""));
  const { error } = await db.from("video_ideas").insert(rows);
  if (error) throw new Error("video_ideas: " + error.message);
  return rows.length;
}

async function tick(force: string | false) {
  const s = await getState(), items: Item[] = [], done: string[] = [];
  if (!force && s.last_tick && Date.now() - Date.parse(s.last_tick) < 10 * 60e3) return { skipped: "ran less than 10 minutes ago" };
  s.last_tick = new Date().toISOString();
  // 1. Google's numbers, once a day
  if (force || !s.last_pull || Date.now() - Date.parse(s.last_pull) > 20 * H || !s.google?.linked) {
    try { done.push(`search console rows: ${await pull(s)}`); s.error = null; }
    catch (e) { s.error = String((e as Error).message || e).slice(0, 300); items.push({ level: "warn", text: "SEO: Google Search Console se aaj data nahi aaya - " + s.error.slice(0, 120) }); }
  }
  // 2. Where the website stands
  const before = s.summary;
  s.summary = await analyse();
  const a = s.summary;
  for (const x of a.striking) if (x.pos <= 10 && (before?.striking || []).some((b: any) => b.q === x.q && b.pos > 10)) items.push({ level: "warn", text: `SEO: "${x.q}" ab Google ke page 1 par (position ${x.pos})` });
  for (const x of a.down.slice(0, 2)) items.push({ level: "warn", text: `SEO: "${x.q}" neeche gaya ${x.was} → ${x.pos} (page ${x.page})` });
  // 3. Website leads and clicks since the last run
  const since = before?.at || new Date(Date.now() - D).toISOString();
  const { data: ev } = await db.from("web_events").select("kind").gt("at", since);
  const n = (k: string) => (ev || []).filter((e: any) => e.kind === k).length;
  if ((ev || []).length) items.push({ level: n("lead") ? "bad" : "warn", text: `Website: ${n("lead")} form query, ${n("whatsapp")} WhatsApp, ${n("call")} call click${n("lead") ? " - Queries mein dekhein aur aaj jawab dein" : ""}` });
  // 4. Weekly report + 2 topics (not on the same run as a long blog draft: the server gives each run about 2 minutes)
  let busy = false;
  if (force === "weekly" || !s.last_week || Date.now() - Date.parse(s.last_week) > 6.5 * D) {
    try { await weekly(s); busy = true; done.push("weekly report"); items.push({ level: "warn", text: "SEO hafta report: " + s.report.text.split("\n").slice(0, 2).join(" · ") }); }
    catch (e) { items.push({ level: "warn", text: "SEO: weekly report nahi ban saki - " + String((e as Error).message).slice(0, 100) }); }
  }
  // 5. One blog draft a day from the queue, while the owner keeps up with reading them
  const { count: waiting } = await db.from("blog_posts").select("id", { count: "exact", head: true }).eq("status", "Draft").eq("source", "autopilot");
  if (!busy && s.queue?.length && (waiting ?? 0) < MAX_WAITING_DRAFTS && (force || !s.last_draft || Date.now() - Date.parse(s.last_draft) > 20 * H)) {
    try { const t = await draftOne(s); if (t) { done.push("draft: " + t); busy = !t.startsWith("skipped"); } }
    catch (e) { items.push({ level: "warn", text: "SEO: blog draft nahi bana - " + String((e as Error).message).slice(0, 100) }); }
  }
  const { count: drafts } = await db.from("blog_posts").select("id", { count: "exact", head: true }).eq("status", "Draft").eq("source", "autopilot");
  if (drafts) items.push({ level: (drafts ?? 0) >= MAX_WAITING_DRAFTS ? "bad" : "warn", text: `SEO: ${drafts} blog draft tayyar - Growth mein parh kar Publish dabayen${(drafts ?? 0) >= MAX_WAITING_DRAFTS ? " (naye tab tak nahi likhe jayenge)" : ""}` });
  // 6. Google reviews for finished projects
  try { await reviews(s, items); } catch { /* projects table not readable: skip */ }
  // 7. Videos: 2 new ideas a week while fewer than 4 wait (not on a run that already wrote a long text)
  if (!busy && (!s.last_videos || Date.now() - Date.parse(s.last_videos) > 6.5 * D)) {
    try {
      const { count: open } = await db.from("video_ideas").select("id", { count: "exact", head: true }).eq("status", "idea");
      s.last_videos = new Date().toISOString();
      if ((open ?? 0) < MIN_VIDEO_IDEAS) { const k = await videoIdeas(2, "weekly", s); done.push(`video ideas: ${k}`); items.push({ level: "warn", text: `Videos: ${k} naye video ideas tayyar - Growth → Videos mein script aur caption dekhein` }); }
    } catch (e) { items.push({ level: "warn", text: "Videos: ideas nahi bane - " + String((e as Error).message).slice(0, 100) }); }
  }
  // 8. Google's own index state for every page in the sitemap (the hand-made pages too, not only blog posts)
  if (!busy) {
    try { const n = await inspectSome(8); if (n) done.push(`google index checks: ${n}`); }
    catch (e) { done.push("google index checks failed: " + String((e as Error).message).slice(0, 100)); }
  }
  s.items = items.slice(0, 10);
  s.done = done;
  await saveState(s);
  return { ok: true, done, items: s.items.length };
}

// ───────── Instant indexing: IndexNow (Bing, Yandex and the other IndexNow engines) and Google Search Console ─────────
// The IndexNow key is public by design: the website serves it at /<key>.txt, which is how the search engines check it.
const INDEXNOW_KEY = "a5f3c1e9d2b84f6e9c7a0b1d3e5f7a92";
const SITEMAP = SITE + "/sitemap.xml";
/** A public address on the website, written the way the build and Growth write it, or "" for anything else. */
function pageUrl(v: unknown): string {
  try {
    const u = new URL(String(v || "").trim());
    if (u.protocol !== "https:" || u.hostname !== "al-swaticontracting.com") return "";
    let path = u.pathname.replace(/\/{2,}/g, "/");
    if (!/\.[a-z0-9]{2,5}$/i.test(path) && !path.endsWith("/")) path += "/";
    return SITE + path;
  } catch { return ""; }
}
async function indexNow(urls: string[]): Promise<number> {
  const r = await fetch("https://api.indexnow.org/indexnow", { method: "POST", signal: AbortSignal.timeout(20000),
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host: "al-swaticontracting.com", key: INDEXNOW_KEY, keyLocation: `${SITE}/${INDEXNOW_KEY}.txt`, urlList: urls }) });
  await r.text().catch(() => "");
  return r.status; // 200 or 202 = received
}
/** Resubmits sitemap.xml in Search Console, so Google reads the new and changed addresses in it. */
async function sitemapSubmit(): Promise<{ code: number; why?: string }> {
  const tok = await googleToken(true);
  if (!tok) return { code: 0, why: "Google Search Console is not linked" };
  if (!canWrite()) return { code: 403, why: "the Google sign-in can only read: press Sign in with Google again in Growth to allow sitemap resubmits" };
  const r = await fetch(`https://searchconsole.googleapis.com/webmasters/v3/sites/${encodeURIComponent(GSC_SITE)}/sitemaps/${encodeURIComponent(SITEMAP)}`,
    { method: "PUT", headers: { authorization: "Bearer " + tok }, signal: AbortSignal.timeout(20000) });
  const t = await r.text().catch(() => "");
  return r.ok ? { code: r.status } : { code: r.status, why: `Google ${r.status}: ${t.slice(0, 160)}` };
}
/** Google's own status for one address (URL Inspection: indexed or not, last crawl). Reading only. */
async function inspect(tok: string, url: string) {
  const now = new Date().toISOString();
  const r = await fetch("https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", { method: "POST", signal: AbortSignal.timeout(30000),
    headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: JSON.stringify({ inspectionUrl: url, siteUrl: GSC_SITE, languageCode: "en-US" }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) return { google_checked_at: now, google_error: `Google ${r.status}: ${clean(j?.error?.message, 160)}` };
  const x = j?.inspectionResult?.indexStatusResult || {};
  return { google_state: clean(x.coverageState || x.indexingState, 120) || null, google_verdict: clean(x.verdict, 20) || null,
    google_crawled_at: x.lastCrawlTime || null, google_checked_at: now, google_error: null };
}
/** Asks Google (URL Inspection) about a few sitemap pages per run: pages never checked first, then pages not checked for
 *  7 days. A page in the sitemap without a row gets one. Google allows 2,000 checks a day; this uses about 10. */
async function inspectSome(max: number) {
  const tok = await googleToken().catch(() => null);
  if (!tok) return 0;
  const urls = [...new Set((await sitemap()).map(pageUrl).filter((u) => u && !u.endsWith("/sitemap.xml")))];
  if (!urls.length) return 0;
  const { data: rows } = await db.from("index_status").select("url, google_checked_at").in("url", urls);
  const when = new Map((rows || []).map((r: any) => [r.url, r.google_checked_at as string | null]));
  const missing = urls.filter((u) => !when.has(u));
  if (missing.length) await db.from("index_status").upsert(missing.map((url) => ({ url, updated_at: new Date().toISOString() })), { onConflict: "url", ignoreDuplicates: true });
  const stale = Date.now() - 7 * D;
  const due = [...urls.filter((u) => !when.get(u)), ...urls.filter((u) => when.get(u) && Date.parse(when.get(u)!) < stale).sort((a, b) => Date.parse(when.get(a)!) - Date.parse(when.get(b)!))];
  let n = 0;
  for (const url of due.slice(0, max)) { await db.from("index_status").upsert({ url, ...(await inspect(tok, url)), updated_at: new Date().toISOString() }, { onConflict: "url" }); n++; }
  return n;
}

/** IndexNow for these addresses, one sitemap resubmit for Google (at most every 10 minutes from the build), saved for Growth. */
async function sendPings(urls: string[], by: "build" | "erp") {
  if (!urls.length) return { ok: true, sent: 0 };
  const now = new Date().toISOString();
  let code = 0, sm: { code: number; why?: string } = { code: 0 };
  try { code = await indexNow(urls); } catch (e) { console.error("IndexNow", e); }
  const { data: lately } = await db.from("index_status").select("url").gte("sitemap_at", new Date(Date.now() - 10 * 60e3).toISOString()).limit(1);
  if (by === "erp" || !lately?.length) { try { sm = await sitemapSubmit(); } catch (e) { sm = { code: 0, why: clean((e as Error).message, 160) }; } }
  const rows = urls.map((url) => ({ url, indexnow_at: now, indexnow_code: code, indexnow_by: by, ...(sm.code ? { sitemap_at: now, sitemap_code: sm.code } : {}), updated_at: now }));
  const { error } = await db.from("index_status").upsert(rows, { onConflict: "url" });
  if (error) throw new Error(error.message);
  console.log("index_ping", JSON.stringify({ by, sent: urls.length, indexnow: code, sitemap: sm }));
  return { ok: true, sent: urls.length, indexnow: code, sitemap: sm };
}

/** Asks GitHub to rebuild al-swaticontracting.com right away (the "Blog from the ERP" workflow, event erp-publish).
 *  Needs the secret GITHUB_SITE_TOKEN: a fine-grained GitHub token for the al-swati-website repository only, with
 *  "Contents: Read and write". Without it the website still updates on its own schedule (about every 30-60 minutes). */
async function siteRebuild() {
  // A pasted token can carry invisible characters (a space, line break or direction mark) or be pasted twice:
  // keep only letters, digits and "_", then try each GitHub token found in it, the last one first.
  const raw = (Deno.env.get("GITHUB_SITE_TOKEN") || "").replace(/[^A-Za-z0-9_]/g, "");
  if (!raw) return { started: false, why: "no GITHUB_SITE_TOKEN secret yet - the website picks the change up on its next scheduled build" };
  const found = [...raw.matchAll(/github_pat_[A-Za-z0-9]{22}_[A-Za-z0-9]{59}|ghp_[A-Za-z0-9]{36}/g)].map((m) => m[0]);
  const tries = [...new Set(found.length ? found.reverse() : [raw])];
  let out: { started: boolean; why?: string } = { started: false }, used = "";
  for (const tok of tries) {
    used = tok;
    const r = await fetch("https://api.github.com/repos/hussainkhan-maker/al-swati-website/dispatches", {
      method: "POST", signal: AbortSignal.timeout(15000),
      headers: { Authorization: `Bearer ${tok}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "al-swati-erp" },
      body: JSON.stringify({ event_type: "erp-publish" }),
    });
    out = r.status === 204 ? { started: true } : { started: false, why: `GitHub answered ${r.status}: ${(await r.text()).slice(0, 160)}` };
    if (r.status !== 401) break; // only "Bad credentials" is worth trying the next token for
  }
  // For the logs: never the token itself, only lengths and kind.
  const kind = used.startsWith("github_pat_") ? "fine-grained" : used.startsWith("ghp_") ? "classic" : "unknown kind";
  console.log("site_rebuild", JSON.stringify({ ...out, token: `${raw.length} characters saved, ${found.length} GitHub token(s) in it, used ${used.length} characters (${kind})` }));
  return out;
}

async function isAdmin(req: Request) {
  const u = createClient(URL_, ANON, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
  const { data } = await u.auth.getUser();
  if (!data?.user) return false;
  const { data: prof } = await db.from("profiles").select("role, active").eq("id", data.user.id).single();
  return prof?.role === "admin" && !!prof?.active;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const json = (b: unknown, st = 200) => new Response(JSON.stringify(b), { status: st, headers: { ...cors, "content-type": "application/json" } });
  try {
    const p = await req.json().catch(() => ({}));
    if (p.action === "tick") return json(await tick(false));
    if (p.action === "run") {
      if (!(await isAdmin(req))) return json({ error: "Only Super-Admin" }, 403);
      return json(await tick(p.force === "weekly" ? "weekly" : "now"));
    }
    if (p.action === "video_ideas") { // Growth → Videos: "Write 3 new ideas"
      if (!(await isAdmin(req))) return json({ error: "Only Super-Admin" }, 403);
      return json({ ok: true, added: await videoIdeas(Math.min(3, Math.max(1, Number(p.n) || 3)), "manual", await getState()) });
    }
    if (p.action === "site_rebuild") { // after Publish / Unpublish / Save of a public post: rebuild the website now
      if (!(await isAdmin(req))) return json({ error: "Only Super-Admin" }, 403);
      return json(await siteRebuild());
    }
    if (String(p.action || "").startsWith("google_")) {
      if (!(await isAdmin(req))) return json({ error: "Only Super-Admin" }, 403);
      if (p.action === "google_status") {
        const L = await gLink(), linked = !!(L?.refresh_token || Deno.env.get("GOOGLE_SERVICE_ACCOUNT"));
        if (linked && !Deno.env.get("GOOGLE_SERVICE_ACCOUNT")) await ownerToken().catch(() => null); // learns what the sign-in allows
        return json({ linked, account: L?.account || null, error: L?.last_error || null, ready: !!G_SECRET, write: linked && canWrite() });
      }
      if (p.action === "google_start") return json(await googleStart());
      if (p.action === "google_finish") return json(await googleFinish(p));
      if (p.action === "google_disconnect") {
        const L = await gLink();
        if (L?.refresh_token) await fetch("https://oauth2.googleapis.com/revoke?token=" + encodeURIComponent(L.refresh_token), { method: "POST" }).catch(() => {});
        await saveGLink({ refresh_token: null, account: null, last_error: null });
        const st = await getState(); st.google = { linked: false }; await saveState(st);
        return json({ ok: true });
      }
    }
    // From the website build (public), once GitHub Pages has published: the same address is pinged at most every 10 minutes.
    if (p.action === "index_ping") {
      // only addresses the live sitemap lists (the build calls after publishing, so new pages are in it): nobody can use this to ping made-up pages
      const map = await fetch(`${SITEMAP}?v=${Date.now()}`, { signal: AbortSignal.timeout(15000) }).then((r) => (r.ok ? r.text() : "")).catch(() => "");
      const listed = new Set([SITEMAP, ...[...map.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => pageUrl(m[1]))]);
      const urls = [...new Set((Array.isArray(p.urls) ? p.urls : []).map(pageUrl).filter((u: string) => listed.has(u)))].slice(0, 200) as string[];
      if (!urls.length) return json({ ok: true, sent: 0 });
      const { data: recent } = await db.from("index_status").select("url").in("url", urls).gte("indexnow_at", new Date(Date.now() - 10 * 60e3).toISOString());
      const done = new Set((recent || []).map((r: any) => r.url));
      return json(await sendPings(urls.filter((u) => !done.has(u)), "build"));
    }
    // Growth (Super-Admin): "Re-ping Google" for one page, and Google's own status for up to 10 pages.
    if (p.action === "index_reping" || p.action === "index_check") {
      if (!(await isAdmin(req))) return json({ error: "Only Super-Admin" }, 403);
      const urls = [...new Set((p.action === "index_reping" ? [p.url] : Array.isArray(p.urls) ? p.urls : []).map(pageUrl).filter(Boolean))].slice(0, 10) as string[];
      if (!urls.length) return json({ error: "No address on al-swaticontracting.com" }, 400);
      const sent = p.action === "index_reping" ? await sendPings(urls, "erp") : null;
      const tok = await googleToken().catch(() => null);
      if (tok) for (const url of urls) await db.from("index_status").upsert({ url, ...(await inspect(tok, url)), updated_at: new Date().toISOString() }, { onConflict: "url" });
      const { data: rows } = await db.from("index_status").select("*").in("url", urls);
      return json({ ok: true, google: !!tok, sent, rows: rows || [] });
    }
    // From the website (public). A daily-salted fingerprint of the visitor's address stops floods; nothing else is kept.
    if (p.action === "lead" || p.action === "event") {
      const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
      const ip_hash = (await sha256(ip + "|" + riyadhDay() + "|" + URL_)).slice(0, 16);
      const { count } = await db.from("web_events").select("id", { count: "exact", head: true }).eq("ip_hash", ip_hash).gte("at", new Date(Date.now() - 10 * 60e3).toISOString());
      if ((count ?? 0) >= 8) return json({ ok: true });
      const row = { page: clean(p.page, 200), lang: p.lang === "ar" ? "ar" : "en", ref: clean(p.ref, 100), utm: clean(p.utm, 200), ip_hash };
      if (p.action === "event") {
        // estimate: the cost calculator was used; estimate_share: a visitor shared his estimate; estimate_open: someone opened a shared estimate
        if (!["whatsapp", "call", "email", "estimate", "estimate_share", "estimate_open"].includes(p.kind)) return json({ error: "Unknown kind" }, 400);
        // a WhatsApp tap carries the reference code that ends the client's first message (W + 5 letters or digits)
        const code = p.kind === "whatsapp" && /^W[0-9A-Z]{5}$/.test(String(p.code || "")) ? String(p.code) : null;
        await db.from("web_events").insert({ ...row, kind: p.kind, ...(code ? { code } : {}) });
        return json({ ok: true });
      }
      if (p.hp) return json({ ok: true }); // the hidden field was filled: a bot
      const name = clean(p.name, 80), phone = clean(p.phone, 30), email = clean(p.email, 120).toLowerCase(), type = clean(p.projectType, 60), msg = clean(p.message, 3000);
      // from the website's cost calculator: what the visitor picked and the range the page showed them
      const e = p.estimate && typeof p.estimate === "object" ? p.estimate : null;
      const est = e ? { type: clean(e.type, 60), material: clean(e.material, 60), fixing: clean(e.fixing, 60), area: Math.round(Number(e.area) || 0),
        lo: Math.round(Number(e.lo) || 0), hi: Math.round(Number(e.hi) || 0), weeks: clean(e.weeks, 12) } : null;
      const hasEst = !!est && est.area > 0 && est.area <= 100000 && est.lo > 0 && est.hi >= est.lo && est.hi < 1e9;
      const sar = (v: number) => v.toLocaleString("en-US");
      // from /technical-specs/: an engineering office asking for CAD details (.DWG) and a method statement
      const company = clean(p.company, 120), role = clean(p.role, 40), system = clean(p.system, 60), project = clean(p.project, 160);
      const docs: string[] = Array.isArray(p.docs) ? p.docs.map((d: unknown) => clean(d, 40)).filter(Boolean).slice(0, 5) : [];
      const tech = !hasEst && (!!company || docs.length > 0);
      if (!name || !(phone || email) || !msg) return json({ error: "Name, phone or email, and the details are needed." }, 400);
      if (phone && !/^[+\d\s()\-]{7,22}$/.test(phone)) return json({ error: "Check the phone number." }, 400);
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "Check the email." }, 400);
      await db.from("web_events").insert({ ...row, kind: "lead" });
      // Into Queries as "Under Review": a short form message has no BOQ for the AI readers, so the autopilot leaves it to the owner.
      const { data, error } = await db.from("inquiries").insert({
        source: "website", status: "Under Review", from_name: name + (company ? " · " + company : "") + (phone ? " · " + phone : ""), from_email: email || null,
        subject: hasEst ? `Website estimate: ${est!.type} · ${est!.material} · ${sar(est!.area)} m² - ${name}`
          : tech ? `Technical request: ${docs.join(" + ") || "documents"} - ${name}${company ? " (" + company + ")" : ""}` : `Website: ${type || "quote request"} - ${name}`,
        body: `${msg}\n\n— ${hasEst ? "Website cost calculator" : tech ? "Website technical request (/technical-specs/)" : "Website quote form"} —\nName: ${name}\nPhone: ${phone || "-"}\nEmail: ${email || "-"}\nProject type: ${type || "-"}`
          + (hasEst ? `\nEstimate shown: ${est!.type}, ${est!.material}, ${est!.fixing}, ${sar(est!.area)} m², SAR ${sar(est!.lo)} – ${sar(est!.hi)}, ${est!.weeks} weeks` : "")
          + (tech ? `\nCompany: ${company || "-"}\nRole: ${role || "-"}\nDocuments: ${docs.join(", ") || "-"}\nFixing system: ${system || "-"}\nProject: ${project || "-"}` : "")
          + `\nPage: ${row.page || "-"} (${row.lang})\nCame from: ${row.ref || "direct"}${row.utm ? "\nCampaign: " + row.utm : ""}`,
        dedupe_key: `web|${phone.replace(/\D/g, "") || email}|${riyadhDay()}`,
      }).select("ref").single();
      if (error && !/duplicate|unique/i.test(error.message)) throw new Error(error.message);
      if (data?.ref) { // the main agent hears about it straight away
        const s = await getState();
        const what = hasEst ? ` - estimate ${est!.material}, ${sar(est!.area)} m², SAR ${sar(est!.lo)}–${sar(est!.hi)}`
          : tech ? `${company ? " (" + company + ")" : ""}${email ? " " + email : ""} - ${docs.join(" + ") || "technical documents"}` : type ? " - " + type : "";
        s.items = [{ level: "bad", text: `${tech ? "Technical request" : "Website query"} ${data.ref}: ${name}${phone ? " " + phone : ""}${what}. Aaj call ya WhatsApp karein` }, ...(s.items || [])].slice(0, 10);
        await saveState(s);
      }
      return json({ ok: true, ref: data?.ref || null });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
