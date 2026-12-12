// Home: what the system is learning. This month's targets with today's progress (the main agent sets them; the app counts
// them from the data), then what worked among the website changes, the lessons every agent now follows, and this week's
// trends. Everything comes from preferences.learning_state and the table learning_changes, written by the "brain" function.
// Also the rank board of the money searches (preferences.rank_board, kept by the Ranking doctor) and what went public this week.
import React, { useEffect, useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { useData } from "../lib/data";
import { supabase } from "../lib/supabase";
import { Card, Fold, Pill, Row, SectionHead, T, useColors } from "../ui";

const LABEL: Record<string, string> = {
  website_leads: "Website se WhatsApp, call, email",
  erp_queries: "App mein client queries",
  quotes_in_app: "App mein quotations",
  google_clicks: "Google se clicks",
  google_impressions: "Google mein dikhna",
  estimates: "Cost calculator ka istemaal",
};
const WHO: Record<string, string> = { ranking: "Ranking agent", ideas: "Ideas agent", competitor: "Competitor agent", seo: "SEO agent", trends: "Trends agent", owner: "Aap" };
const VERDICT: Record<string, [string, "good" | "warn" | "bad" | "plain"]> = {
  worked: ["Kaam aaya", "good"], no_effect: ["Farq nahi", "warn"], worse: ["Nuqsan", "bad"], unclear: ["Abhi pata nahi", "plain"],
};
const STRENGTH: Record<string, [string, "good" | "acc" | "plain"]> = { strong: ["Pakka", "good"], medium: ["Darmiyana", "acc"], weak: ["Kamzor", "plain"] };
// The money searches the company wants on page 1 (handbook "Company operating system", owner 12 Dec 2026).
const MONEY = ["تركيب حجر", "تركيب حجر الرياض", "واجهات حجر الرياض", "حجر الرياض للواجهات", "تركيب رخام", "سعر تركيب الحجر ميكانيكي",
  "تركيب حجر ميكانيكي", "مقاول حجر", "واجهات بورسلان", "stone cladding riyadh", "marble installation riyadh"];
const OUT: Record<string, string> = { blog: "Blog", case: "Project page", district: "Ilaqe ka page", video: "Video", social_batch: "Social posts", gbp_post: "Google Maps", photo: "Photos" };
const KIND: Record<string, string> = { article: "Article", district: "Ilaqe ka page", project: "Project page", boost: "Page upgrade", rewrite: "Page dobara likha", page_change: "Page mein tabdeeli" };

export default function Learning() {
  const { d } = useData(); const c = useColors();
  const ls = ((d.preferences || []).find((p: any) => p.key === "learning_state")?.value || {}) as any;
  const board = ((d.preferences || []).find((p: any) => p.key === "rank_board")?.value || null) as any;
  const [changes, setChanges] = useState<any[]>([]);
  const [out, setOut] = useState<any[]>([]);
  useEffect(() => { // what went public in the last 7 days (only work that passed the check)
    supabase.from("qa_queue").select("kind, title, released_at").eq("status", "released").neq("kind", "website_change")
      .gte("released_at", new Date(Date.now() - 7 * 864e5).toISOString()).order("released_at", { ascending: false }).limit(50)
      .then(({ data }) => setOut(data || []), () => {});
  }, [ls.progress_at]);
  useEffect(() => {
    supabase.from("learning_changes").select("id, kind, title, pages, live_at, check14, check28, verdict").not("check14", "is", null)
      .order("live_at", { ascending: false }).limit(40).then(({ data }) => setChanges(data || []), () => {});
  }, [ls.progress_at]);
  const plan = ls.plan, prog = (ls.progress || []) as any[], lessons = (ls.lessons || []) as any[], trends = (ls.trends?.items || []) as any[];
  if (!plan?.month && !lessons.length && !trends.length && !changes.length && !board) return null; // before the first plan is made

  // Rank board: the weekly Google check when there is one, else Search Console's last 14 days.
  const track: Record<string, any> = {}; (board?.rows || []).forEach((r: any) => { track[String(r.q).toLowerCase()] = r; });
  const gsc: Record<string, any> = {}; (board?.gsc || []).forEach((r: any) => { gsc[String(r.q).toLowerCase()] = r; });
  const ranks = MONEY.map((q) => {
    const t = track[q.toLowerCase()], g = gsc[q.toLowerCase()];
    const pos = t && t.pos != null ? Number(t.pos) : g && g.pos != null ? Number(g.pos) : null;
    const prev = t && t.pos != null ? (t.prev != null ? Number(t.prev) : null) : g && g.pos_prev != null ? Number(g.pos_prev) : null;
    return { q, pos, prev, imp: g?.imp || 0 };
  });
  const outCount: Record<string, number> = {}; out.forEach((x) => { outCount[x.kind] = (outCount[x.kind] || 0) + 1; });

  const count: Record<string, number> = {};
  changes.forEach((x) => { const v = (x.check28 || x.check14)?.verdict; if (v) count[v] = (count[v] || 0) + 1; });
  const review = (ls.reviews || [])[0];

  return (
    <>
      {plan?.month ? (
        <Card style={{ gap: 6 }}>
          <SectionHead title="Is mahine ke target" sub={plan.focus || undefined} />
          {(plan.targets || []).map((t: any, i: number) => {
            const p = prog[i] || {}, pos = t.metric === "keyword_position", pct = Math.max(0, Math.min(100, Number(p.pct) || 0));
            return (
              <View key={i} style={{ gap: 5, paddingVertical: 8, borderTopWidth: i ? 1 : 0, borderColor: c.line }}>
                <Row><T bold style={{ flex: 1 }}>{pos ? `Google pe "${t.q}"` : LABEL[t.metric] || t.metric}</T>
                  {p.now != null ? <Pill kind={p.on_track ? "good" : "warn"} text={pct >= 100 ? "Poora" : p.on_track ? "Theek chal raha" : "Peeche"} /> : null}</Row>
                <View style={{ height: 8, borderRadius: 4, backgroundColor: c.sunk, overflow: "hidden" }}>
                  <View style={{ width: `${pct}%`, height: 8, borderRadius: 4, backgroundColor: p.on_track ? c.good : c.warn }} />
                </View>
                <T size={13} muted>{pos ? `Abhi position ${p.now ?? "—"} · target ${t.goal} ya upar` : `${p.now ?? "—"} / ${t.goal}`}{t.why ? ` · ${t.why}` : ""}</T>
              </View>);
          })}
          {(plan.steps || []).length ? (
            <View style={{ backgroundColor: c.sunk, borderRadius: 12, padding: 12, gap: 4, marginTop: 4 }}>
              <T size={13} bold>Plan</T>
              {plan.steps.map((s: any, i: number) => <T key={i} size={13}>{`${WHO[s.who] || s.who}: ${s.what}`}</T>)}
            </View>) : null}
          {review ? <T size={12} muted>{`Pichla mahina (${review.month}): ${String(review.text).split("\n")[0]}`}</T> : null}
        </Card>
      ) : null}

      {board ? (
        <Card style={{ gap: 4 }}>
          <SectionHead title="Google ranking: kaam wali searches" sub={board.checked_at ? `Google check ${String(board.checked_at).slice(0, 10)} (mobile, Riyadh)` : `Google Search Console, pichle 14 din${board.gsc_at ? " · " + board.gsc_at : ""}`} />
          {ranks.map((r, i) => {
            const page1 = r.pos != null && r.pos <= 10, page2 = r.pos != null && r.pos > 10 && r.pos <= 20;
            const move = r.pos != null && r.prev != null ? Math.round((r.prev - r.pos) * 10) / 10 : 0;
            return (
              <Row key={r.q} style={{ paddingVertical: 6, borderTopWidth: i ? 1 : 0, borderColor: c.line }}>
                <T size={14} style={{ flex: 1 }}>{r.q}</T>
                {move ? <T size={13} color={move > 0 ? c.good : c.warn}>{move > 0 ? `▲ ${move}` : `▼ ${-move}`}</T> : null}
                <Pill kind={page1 ? "good" : page2 ? "acc" : "plain"} text={r.pos != null ? `${r.pos}` : "—"} />
              </Row>);
          })}
          <T size={12} muted>{`Hara = page 1 (1-10), doosra rang = page 2 (11-20). "—" = abhi pehle 40 mein nahi ya Google ne dikhaya nahi.${board.tracker_note && !board.checked_at ? " " + board.tracker_note + "." : ""}`}</T>
        </Card>
      ) : null}

      <Card style={{ gap: 6 }}>
        <SectionHead title="Is hafte public hua" sub="Sirf woh kaam jo check ho kar gaya" />
        {out.length ? (
          <>
            <Row wrap>{Object.entries(outCount).map(([k, n]) => <Pill key={k} kind="good" text={`${OUT[k] || k}: ${n}`} />)}</Row>
            {out.slice(0, 6).map((x, i) => <T key={i} size={13} muted numberOfLines={1}>{`${String(x.released_at).slice(5, 10)} · ${x.title || OUT[x.kind] || x.kind}`}</T>)}
          </>
        ) : <T size={13} muted>Is hafte abhi kuch public nahi hua.</T>}
      </Card>

      <Fold title="System kya seekh raha hai" sub={`${changes.length} tabdeeliyon ka natija naapa gaya · ${lessons.length} sabaq · ${trends.length} trends`}>
        <T bold>Kya kaam aaya</T>
        {changes.length ? (
          <>
            <Row wrap>{Object.entries(VERDICT).filter(([k]) => count[k]).map(([k, [label, kind]]) => <Pill key={k} kind={kind} text={`${label}: ${count[k]}`} />)}</Row>
            {changes.slice(0, 8).map((x) => {
              const k = x.check28 || x.check14, [label, kind] = VERDICT[k?.verdict] || ["—", "plain"];
              return (
                <View key={x.id} style={{ gap: 2, paddingVertical: 6, borderTopWidth: 1, borderColor: c.line }}>
                  <Row><Pill kind={kind} text={x.check28 ? label : `${label} (14 din)`} /><T size={12} muted style={{ flex: 1 }}>{`${KIND[x.kind] || x.kind} · ${String(x.live_at).slice(0, 10)}`}</T></Row>
                  <T size={14}>{x.title}</T>
                  <T size={12} muted>{k?.why}</T>
                </View>);
            })}
          </>
        ) : <T size={13} muted>Har nayi tabdeeli ka natija 14 aur 28 din baad naapa jata hai. Pehle natije jald aayenge.</T>}

        <T bold style={{ marginTop: 8 }}>Sabaq (har agent inhein parhta hai)</T>
        {lessons.length ? lessons.map((x, i) => {
          const [label, kind] = STRENGTH[x.strength] || STRENGTH.weak;
          return <Row key={i} style={{ alignItems: "flex-start" }}><Pill kind={kind} text={label} /><T size={14} style={{ flex: 1 }}>{x.ur || x.en}</T></Row>;
        }) : <T size={13} muted>Abhi koi sabaq nahi: kam az kam 2 milte julte natije chahiye.</T>}

        <T bold style={{ marginTop: 8 }}>Is hafte ke trends</T>
        {trends.length ? trends.map((x, i) => (
          <View key={i} style={{ gap: 2, paddingVertical: 6, borderTopWidth: i ? 1 : 0, borderColor: c.line }}>
            <T size={14} bold>{x.title}</T>
            <T size={13}>{x.fact}</T>
            <T size={13} color={c.accent}>{x.for_us}</T>
            {x.source ? <Pressable onPress={() => Linking.openURL(x.source).catch(() => {})}><T size={12} muted>{`Source${x.date ? " · " + x.date : ""}`}</T></Pressable> : null}
          </View>)) : <T size={13} muted>Trends agent hafte mein ek dafa chalta hai.</T>}
      </Fold>
    </>
  );
}
