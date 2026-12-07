// The learning loop of the "brain" function: what the team changed on the website, whether it worked, and how this
// month's targets are going. Everything here is plain counting from the company's own data (Google Search Console rows,
// website taps, queries, quotations): no AI, so it costs nothing and gives the same answer every time.
//  • syncChanges – writes every website change into learning_changes (new articles, district and project pages,
//                  rewritten pages, page changes the team applied), with the day it went live.
//  • measureDue  – 14 and 28 days after a change: the page's numbers before and after, and a verdict.
//  • targetValue / progressOf – the monthly targets the main agent sets, measured from the data.
// The functions take the database client as an argument so they can also be checked outside Supabase.

export const SITE = "https://al-swaticontracting.com";
const D = 864e5, H = 3600e3;
const r1 = (n: number) => Math.round(n * 10) / 10;
const iso = (t: number) => new Date(t).toISOString();
const day = (t: number) => iso(t).slice(0, 10);
/** Riyadh's month, e.g. "2026-12", and the moment it began. */
export const riyadhMonth = (t = Date.now()) => new Date(t + 3 * H).toISOString().slice(0, 7);
export const monthStart = (m: string) => Date.parse(`${m}-01T00:00:00+03:00`);
export const monthEnd = (m: string) => { const [y, mo] = m.split("-").map(Number); return Date.parse(`${mo === 12 ? y + 1 : y}-${String(mo === 12 ? 1 : mo + 1).padStart(2, "0")}-01T00:00:00+03:00`); };

/** "/blog/x", "https://al-swaticontracting.com/blog/x/?a=1" → "/blog/x/" (pages end in "/" unless they are files). */
export function normPath(t: string): string {
  let s = String(t || "").trim().replace(/^https?:\/\/[^/]+/i, "").split(/[?#]/)[0];
  if (!s.startsWith("/")) s = "/" + s;
  if (!/\.[a-z0-9]+$/i.test(s) && !s.endsWith("/")) s += "/";
  return s;
}
/** Where a published article lives on the website. Arabic twins drop their "-ar" ending under /ar/blog/. */
export function postPath(p: { slug?: string; lang?: string; target_path?: string | null }): string {
  if (p.target_path) return normPath(p.target_path);
  const slug = String(p.slug || "");
  return p.lang === "ar" ? `/ar/blog/${slug.replace(/-ar$/, "")}/` : `/blog/${slug}/`;
}
const urlsOf = (pages: string[]) => pages.flatMap((p) => [SITE + p, SITE + p.replace(/\/$/, "")]);

export type Stats = { days: number; impr: number; clicks: number; pos: number | null; kw: { impr: number; clicks: number; pos: number | null } | null;
  best: { q: string; impr: number; pos: number } | null; leads: number; estimates: number };
const LEAD_KINDS = new Set(["whatsapp", "call", "email", "lead"]);

/** Pure: the numbers for some pages in one window, from Search Console rows and website taps already fetched. */
export function statsFrom(rows: any[], events: any[], pages: string[], keyword: string | null | undefined, dataDays: number): Stats {
  const want = new Set(pages);
  let impr = 0, clicks = 0, p = 0;
  const kw = keyword ? String(keyword).trim().toLowerCase() : "";
  let ki = 0, kc = 0, kp = 0;
  const byQ: Record<string, { i: number; p: number }> = {};
  for (const r of rows) {
    if (!want.has(normPath(r.page))) continue;
    const i = Number(r.impressions) || 0, pos = Number(r.position) || 0;
    impr += i; clicks += Number(r.clicks) || 0; p += pos * i;
    const q = String(r.query || "").trim().toLowerCase();
    if (kw && q === kw) { ki += i; kc += Number(r.clicks) || 0; kp += pos * i; }
    const b = (byQ[q] ??= { i: 0, p: 0 }); b.i += i; b.p += pos * i;
  }
  let best: Stats["best"] = null;
  for (const [q, b] of Object.entries(byQ)) if (b.i && (!best || b.i > best.impr)) best = { q, impr: b.i, pos: r1(b.p / b.i) };
  let leads = 0, estimates = 0;
  for (const e of events) {
    const at = normPath(e.page || ""), from = /^https?:\/\/(www\.)?al-swaticontracting\.com/i.test(String(e.ref || "")) ? normPath(e.ref) : "";
    if (!want.has(at) && !want.has(from)) continue;
    if (LEAD_KINDS.has(e.kind)) leads++; else if (e.kind === "estimate") estimates++;
  }
  return { days: dataDays, impr, clicks, pos: impr ? r1(p / impr) : null, kw: kw ? { impr: ki, clicks: kc, pos: ki ? r1(kp / ki) : null } : null, best, leads, estimates };
}

export type Verdict = "worked" | "no_effect" | "worse" | "unclear";
const nums = (s: Stats) => `${s.impr} dafa dikha, ${s.clicks} click${s.pos != null ? `, position ${s.pos}` : ""}${s.leads ? `, ${s.leads} WhatsApp/call/email` : ""}`;
/** Pure: did the change work? A page that barely existed before is judged on its own numbers; an existing page is
 *  compared with itself before the change, per day of data, and only with enough data on both sides. */
export function judge(before: Stats, after: Stats): { verdict: Verdict; why: string } {
  const isNew = before.impr < 5 && before.leads === 0;
  const per = (x: number, s: Stats) => (s.days ? x / s.days : 0);
  if (isNew) {
    const tail = `Baad mein: ${nums(after)}`;
    if (after.leads >= 1) return { verdict: "worked", why: `Is page se ${after.leads} WhatsApp/call/email aaye. ${tail}` };
    if (after.clicks >= 3) return { verdict: "worked", why: `Google se ${after.clicks} click aaye. ${tail}` };
    if (after.best && after.best.pos <= 10 && after.best.impr >= 10) return { verdict: "worked", why: `"${after.best.q}" pe position ${after.best.pos} (page 1). ${tail}` };
    if (after.impr < 30 && after.clicks === 0) return { verdict: "no_effect", why: `Google ne sirf ${after.impr} dafa dikhaya, koi click nahi.` };
    return { verdict: "unclear", why: `Abhi faisla nahi: ${nums(after)}.` };
  }
  const tail = `Pehle: ${nums(before)} · Baad: ${nums(after)}`;
  const kwOk = !!(before.kw && after.kw && before.kw.impr >= 10 && after.kw.impr >= 10 && before.kw.pos != null && after.kw.pos != null);
  const kd = kwOk ? before.kw!.pos! - after.kw!.pos! : 0;
  const pageOk = before.impr >= 30 && after.impr >= 30 && before.pos != null && after.pos != null;
  const pd = pageOk ? before.pos! - after.pos! : 0;
  const kwText = kwOk ? `Search ki position ${before.kw!.pos} → ${after.kw!.pos}. ` : "";
  if (after.leads >= 1 && per(after.leads, after) > per(before.leads, before)) return { verdict: "worked", why: `WhatsApp/call/email barhe. ${kwText}${tail}` };
  if (kwOk && kd >= 3) return { verdict: "worked", why: `${kwText}${tail}` };
  if (after.clicks >= 3 && per(after.clicks, after) >= 1.5 * per(before.clicks, before)) return { verdict: "worked", why: `Roz ke click barhe. ${kwText}${tail}` };
  if (pageOk && !kwOk && pd >= 3) return { verdict: "worked", why: `Page ki position ${before.pos} → ${after.pos}. ${tail}` };
  if (kwOk && kd <= -3) return { verdict: "worse", why: `${kwText}${tail}` };
  if (pageOk && !kwOk && pd <= -3) return { verdict: "worse", why: `Page ki position ${before.pos} → ${after.pos}. ${tail}` };
  if (kwOk || pageOk) return { verdict: "no_effect", why: `Koi khaas farq nahi. ${kwText}${tail}` };
  return { verdict: "unclear", why: `Abhi data kam hai. ${tail}` };
}

/** Every website change since the learning loop's start, written once (a change already listed is left as it is). */
export async function syncChanges(db: any, since = "2026-11-01"): Promise<number> {
  const { data: posts, error: e1 } = await db.from("blog_posts").select("id, slug, lang, title, source, published_at, target_path, boost_query, keywords, revision_of")
    .eq("status", "Published").gte("published_at", since).limit(1000);
  if (e1) throw new Error("posts: " + e1.message);
  const { data: done, error: e2 } = await db.from("agent_inbox").select("id, source, title, data, decided_at, created_at, result")
    .eq("kind", "approval").eq("status", "done").gte("created_at", since).limit(1000);
  if (e2) throw new Error("inbox: " + e2.message);
  const kindOf = (p: any) => p.source === "boost" ? "boost" : p.revision_of ? "rewrite" : p.source === "area" ? "district" : p.source === "case" ? "project" : "article";
  const rows = [
    ...(posts || []).filter((p: any) => p.published_at).map((p: any) => ({ id: "post:" + p.id, kind: kindOf(p), title: String(p.title || "").slice(0, 200), pages: [postPath(p)],
      keyword: String(p.boost_query || (p.keywords || [])[0] || "").slice(0, 160) || null, lang: p.lang || null, source: p.source || null, live_at: p.published_at })),
    // Page changes the team applied (an agent's proposal, then done). Money items are not website changes.
    ...(done || []).filter((x: any) => x.data?.page && x.data?.type !== "price").map((x: any) => ({ id: "inbox:" + x.id, kind: "page_change", title: String(x.title || "").slice(0, 200),
      pages: [normPath(x.data.page)], keyword: x.data.keyword ? String(x.data.keyword).slice(0, 160) : null, lang: /^\/ar\//.test(normPath(x.data.page)) ? "ar" : "en",
      source: x.source, note: String(x.result || "").slice(0, 400), live_at: x.decided_at || x.created_at })),
  ];
  if (!rows.length) return 0;
  const { data: have } = await db.from("learning_changes").select("id").in("id", rows.map((r) => r.id));
  const known = new Set((have || []).map((x: any) => x.id));
  const fresh = rows.filter((r) => !known.has(r.id));
  if (!fresh.length) return 0;
  const { error } = await db.from("learning_changes").insert(fresh);
  if (error) throw new Error("learning_changes: " + error.message);
  return fresh.length;
}

/** The numbers for a change's pages between two moments. Search Console counts by day; days without any data are not counted. */
async function windowStats(db: any, pages: string[], keyword: string | null, from: number, to: number): Promise<Stats> {
  const [{ data: rows }, { data: events }, { data: days }] = await Promise.all([
    db.from("seo_rows").select("query, page, clicks, impressions, position").in("page", urlsOf(pages)).gte("day", day(from)).lt("day", day(to)).limit(5000),
    db.from("web_events").select("kind, page, ref").gte("at", iso(from)).lt("at", iso(to)).limit(5000),
    db.from("seo_days").select("day").gte("day", day(from)).lt("day", day(to)),
  ]);
  return statsFrom(rows || [], events || [], pages, keyword, (days || []).length);
}

/** Checks that are due: 14 days after going live (early look) and 28 days (the verdict). Google's numbers arrive about
 *  3 days late, so the "after" window starts 3 days after the change and the check waits for it to end. */
export async function measureDue(db: any, now = Date.now(), cap = 30): Promise<{ checked: number; more: boolean }> {
  const { data: list, error } = await db.from("learning_changes").select("id, pages, keyword, live_at, check14, check28")
    .is("check28", null).lte("live_at", iso(now - 17 * D)).order("live_at").limit(200);
  if (error) throw new Error("learning_changes: " + error.message);
  let checked = 0;
  for (const c of list || []) {
    if (checked >= cap) return { checked, more: true };
    const live = Date.parse(c.live_at), pages = (c.pages || []).map(normPath);
    if (!pages.length) continue;
    const span = now >= live + 31 * D ? 28 : !c.check14 ? 14 : 0;
    if (!span) continue;
    const before = await windowStats(db, pages, c.keyword, live - span * D, live);
    const after = await windowStats(db, pages, c.keyword, live + 3 * D, live + (3 + span) * D);
    const j = judge(before, after);
    const check = { at: iso(now), days: span, before, after, verdict: j.verdict, why: j.why };
    const patch: any = span === 28 ? { check28: check, verdict: j.verdict, verdict_at: iso(now), ...(c.check14 ? {} : { check14: check }) } : { check14: check };
    const { error: e } = await db.from("learning_changes").update(patch).eq("id", c.id);
    if (e) throw new Error("learning_changes: " + e.message);
    checked++;
  }
  return { checked, more: false };
}

/** What a target can measure. The main agent picks from this list only, so the app can count progress by itself. */
export const METRICS: Record<string, { ur: string; lower?: boolean }> = {
  website_leads: { ur: "Website se WhatsApp, call aur email" },
  erp_queries: { ur: "App mein client queries" },
  quotes_in_app: { ur: "App mein bani quotations" },
  google_clicks: { ur: "Google se clicks" },
  google_impressions: { ur: "Google mein dikhna" },
  estimates: { ur: "Cost calculator ka istemaal" },
  keyword_position: { ur: "Google position", lower: true },
};
export type Target = { metric: string; q?: string; goal: number; why?: string };

/** A target's value between two moments (a count), or the latest 14 days' position of the search's main page. */
export async function targetValue(db: any, t: Target, from: number, to: number): Promise<number | null> {
  const count = async (q: any) => { const { count: n } = await q; return n || 0; };
  switch (t.metric) {
    case "website_leads": return count(db.from("web_events").select("id", { count: "exact", head: true }).in("kind", [...LEAD_KINDS]).gte("at", iso(from)).lt("at", iso(to)));
    case "estimates": return count(db.from("web_events").select("id", { count: "exact", head: true }).eq("kind", "estimate").gte("at", iso(from)).lt("at", iso(to)));
    case "erp_queries": return count(db.from("inquiries").select("id", { count: "exact", head: true }).gte("created_at", iso(from)).lt("created_at", iso(to)));
    case "quotes_in_app": return count(db.from("quotes").select("id", { count: "exact", head: true }).gte("created_at", iso(from)).lt("created_at", iso(to)));
    case "google_clicks": case "google_impressions": {
      const { data } = await db.from("seo_days").select("clicks, impressions").gte("day", day(from)).lt("day", day(to));
      return (data || []).reduce((s: number, r: any) => s + (Number(t.metric === "google_clicks" ? r.clicks : r.impressions) || 0), 0);
    }
    case "keyword_position": {
      const q = String(t.q || "").trim();
      if (!q) return null;
      const end = Math.min(to, Date.now()), { data } = await db.from("seo_rows").select("page, impressions, position").eq("query", q).gte("day", day(end - 14 * D)).lt("day", day(end));
      const byPage: Record<string, { i: number; p: number }> = {};
      for (const r of data || []) { const b = (byPage[r.page] ??= { i: 0, p: 0 }); b.i += Number(r.impressions) || 0; b.p += (Number(r.position) || 0) * (Number(r.impressions) || 0); }
      const main = Object.values(byPage).sort((a, b) => b.i - a.i)[0];
      return main?.i ? r1(main.p / main.i) : null;
    }
  }
  return null;
}

/** Pure: how far along a target is, against the share of the month that has passed. */
export function paceOf(t: Target, now: number | null, start: number | null, frac: number) {
  if (now == null) return { now: null, pct: 0, on_track: false };
  if (METRICS[t.metric]?.lower) {
    // a position: done when at or above the goal; on track when it has covered its share of the way from the start
    const s = start ?? now, need = s - t.goal, got = s - now;
    const pct = now <= t.goal ? 100 : need > 0 ? Math.max(0, Math.round((got / need) * 100)) : 0;
    return { now, pct, on_track: now <= t.goal || pct >= Math.round(frac * 100) - 10 };
  }
  const pct = t.goal > 0 ? Math.round((now / t.goal) * 100) : 0;
  return { now, pct, on_track: now >= t.goal || pct >= Math.round(frac * 100) - 10 };
}

/** The month's targets with today's values, ready for the app and for the main agent's prompt. */
export async function progressOf(db: any, plan: any, now = Date.now()) {
  if (!plan?.month || !Array.isArray(plan.targets)) return [];
  const from = monthStart(plan.month), to = monthEnd(plan.month), frac = Math.max(0, Math.min(1, (Math.min(now, to) - from) / (to - from)));
  const out = [];
  for (const [i, t] of plan.targets.entries()) {
    const v = await targetValue(db, t, from, Math.min(now, to));
    out.push({ metric: t.metric, q: t.q || null, goal: t.goal, start: plan.start?.[i] ?? null, ...paceOf(t, v, plan.start?.[i] ?? null, frac) });
  }
  return out;
}

/** A short text of the results so far, for the AI prompts (lessons, plan, review). */
export async function resultsDigest(db: any, limit = 60) {
  const { data } = await db.from("learning_changes").select("kind, title, pages, keyword, lang, source, note, live_at, check14, check28, verdict")
    .not("check14", "is", null).order("live_at", { ascending: false }).limit(limit);
  const list = (data || []).map((c: any) => {
    const k = c.check28 || c.check14;
    return { kind: c.kind, lang: c.lang, title: c.title, page: (c.pages || [])[0], keyword: c.keyword, by: c.source, live: String(c.live_at).slice(0, 10),
      result: c.check28 ? c.check28.verdict : `early (14 days): ${c.check14.verdict}`, why: k.why, note: c.note || undefined };
  });
  const count: Record<string, number> = {};
  for (const c of data || []) { const v = c.check28 ? c.check28.verdict : "early_" + c.check14.verdict; count[v] = (count[v] || 0) + 1; }
  return { count, list };
}
