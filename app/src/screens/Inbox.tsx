// Approvals & Claude: what the growth agents and Claude propose waits here for the owner's yes,
// and the owner writes here what he wants Claude to do. Only results are shown, never how an agent worked.
import React, { useEffect, useState } from "react";
import { Linking, Platform, Pressable, View } from "react-native";
import { useData } from "../lib/data";
import { stamp } from "../lib/fmt";
import { supabase } from "../lib/supabase";
import { PushState, getFocus, onFocus, pushState, setTarget, testPush, turnOnPush } from "../lib/push";
import { Btn, Card, DEEP, Empty, Field, Fold, H1, Pill, Rise, Row, Screen, T, Tabs, useColors, useWide } from "../ui";

export const WHO: Record<string, string> = { main: "Main agent", ranking: "Ranking agent", ideas: "Ideas agent", competitor: "Competitor agent", social: "Social posts", video: "Videos", quote: "Quotations", site: "Site", claude: "Claude", owner: "You" };
const videoFn = async (body: any) => {
  const { data, error } = await supabase.functions.invoke("video", { body });
  if (error) { let m = error.message; try { const j = await (error as any).context?.json?.(); if (j?.error) m = j.error; } catch { /* keep */ } throw new Error(m); }
  return data as any;
};
const riyadh = (iso: string) => { try { return new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Riyadh", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }); } catch { return iso; } };
const brain = async (body: any) => { const { data, error } = await supabase.functions.invoke("brain", { body }); if (error) throw new Error(error.message); if ((data as any)?.error) throw new Error((data as any).error); return data as any; };

// Cards that only point to a screen: the decision is made there (money: the numbers and the payment terms are checked there).
const OPENS: Record<string, { label: string; screen: string; target: string; key: string }> = {
  open_quote: { label: "Quotation kholein", screen: "quotes", target: "quote", key: "quote_id" },
  open_measure: { label: "Paimaish kholein", screen: "sheets", target: "sheet", key: "sheet_id" },
};

export default function Inbox({ go }: { go?: (k: string) => void }) {
  const { d, reload, update, insert } = useData(); const c = useColors(); const wide = useWide();
  const rows = (d.agent_inbox || []) as any[];
  const state = ((d.preferences || []).find((p: any) => p.key === "brain_state")?.value || {}) as any;
  // a tapped notification puts its approval first, open
  const [focus, setFocusId] = useState(getFocus());
  useEffect(() => onFocus(setFocusId), []);
  const waiting = rows.filter((x) => x.kind !== "request" && x.status === "waiting")
    .sort((a, b) => (b.id === focus ? 1 : 0) - (a.id === focus ? 1 : 0) || (Number(b.data?.score) || 0) - (Number(a.data?.score) || 0));
  const withClaude = rows.filter((x) => (x.kind === "request" && ["waiting", "working"].includes(x.status)) || (x.kind !== "request" && ["approved", "working"].includes(x.status)));
  const done = rows.filter((x) => ["done", "rejected"].includes(x.status)).slice(0, 30);
  const [tab, setTab] = useState("waiting"), [busy, setBusy] = useState(""), [msg, setMsg] = useState(""), [ask, setAsk] = useState(""), [open, setOpen] = useState<string | null>(null);
  // Phone notifications: on this phone or laptop, are they on, and what is needed to turn them on
  const [ps, setPs] = useState<PushState>("unsupported");
  useEffect(() => { pushState().then(setPs, () => {}); }, []);
  const turnOn = async () => { setBusy("push"); setMsg(""); try { setPs(await turnOnPush()); } catch (e: any) { setMsg(e.message); } setBusy(""); };
  const test = async () => { setBusy("push"); setMsg(""); try { const r = await testPush(); setMsg(r.phones ? "Test sent. It arrives in a few seconds." : "This phone is not on the list yet. Tap Turn on notifications again."); } catch (e: any) { setMsg(e.message); } setBusy(""); };

  const decide = async (x: any, yes: boolean) => {
    setBusy(x.id); setMsg("");
    try {
      if (x.data?.type === "new_project") {
        if (x.data.project_id) await update("projects", x.data.project_id, { status: yes ? "active" : "closed" }); // a spoken new project waits as "pending" until this yes
        await update("agent_inbox", x.id, { status: yes ? "done" : "rejected", decided_at: new Date().toISOString(), result: yes ? "Kept. Fill in the details under Projects." : "Closed." });
        await reload(["agent_inbox", "projects"]);
      } else if (x.data?.type === "video_review") {
        // a new video: Approve sends it to YouTube for the next slot (as in Growth, Videos); Reject means it is not posted
        if (yes) {
          const r = await videoFn({ action: "approve", id: x.data.video_id, when: "slot" });
          await update("agent_inbox", x.id, { status: "done", decided_at: new Date().toISOString(),
            result: r?.ok ? `Approved. YouTube pe public: ${riyadh(r.publish_at)} (Riyadh). TikTok aur Instagram ki post agle social batch mein aayegi.` : "Approved. YouTube abhi nahi gaya: " + (r?.error || "") + ". App khud dobara koshish karega." });
        } else {
          const { error } = await supabase.from("video_ideas").update({ status: "skipped", updated_at: new Date().toISOString() }).eq("id", x.data.video_id).eq("status", "review");
          if (error) throw new Error(error.message);
          await update("agent_inbox", x.id, { status: "rejected", decided_at: new Date().toISOString(), result: "Not posted." });
        }
        await reload(["agent_inbox", "video_ideas"]);
      } else if (x.data?.type === "social_batch") {
        // Instagram, TikTok and LinkedIn posts: Approve is the go-ahead, and the Social posts agent schedules them on its next run
        await update("agent_inbox", x.id, yes
          ? { status: "working", decided_at: new Date().toISOString(), result: "Approved. The posts will be scheduled within 12 hours." }
          : { status: "rejected", decided_at: new Date().toISOString(), result: "Not posted." });
        await reload(["agent_inbox"]);
      } else {
        await update("agent_inbox", x.id, { status: yes ? "approved" : "rejected", decided_at: new Date().toISOString() });
        if (yes) await brain({ action: "apply", id: x.id }).catch(() => {});
        await reload(["agent_inbox"]);
      }
    } catch (e: any) { setMsg(e.message); }
    setBusy("");
  };
  const send = async () => {
    const text = ask.trim(); if (!text) return;
    setBusy("ask"); setMsg("");
    try { await insert("agent_inbox", { source: "owner", kind: "request", area: "company", title: text.split("\n")[0].slice(0, 120), body: text, status: "waiting" }); setAsk(""); setTab("claude"); }
    catch (e: any) { setMsg(e.message); }
    setBusy("");
  };
  const runNow = async (agent: string) => {
    setBusy(agent); setMsg("");
    try { const r = await brain({ action: "run", agent, force: true }); setMsg(r.error || r.did || "Done"); await reload(["agent_inbox", "preferences"]); }
    catch (e: any) { setMsg(e.message); }
    setBusy("");
  };

  const watch = async (x: any) => {
    setBusy("v" + x.id); setMsg("");
    try { const r = await videoFn({ action: "link", id: x.data.video_id }); if (r?.url) Platform.OS === "web" ? (globalThis as any).open?.(r.url, "_blank") : Linking.openURL(r.url); else setMsg(r?.error || "No video yet"); }
    catch (e: any) { setMsg(e.message); }
    setBusy("");
  };
  const card = (x: any, i: number, actions: boolean) => {
    const long = String(x.body || "").length > 260, tapped = actions && x.id === focus, isOpen = open === x.id || tapped;
    return (
      <Rise key={x.id} i={i}>
        <Card style={{ gap: 10, ...(tapped ? { borderWidth: 2, borderColor: c.accent } : {}) }}>
          {tapped ? <Pill kind="acc" text="Aap ki manzoori chahiye" /> : null}
          <Row style={{ alignItems: "flex-start" }}>
            <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: DEEP.bg, alignItems: "center", justifyContent: "center" }}><T size={15} bold color={DEEP.glow}>{(WHO[x.source] || "A").slice(0, 1)}</T></View>
            <View style={{ flex: 1, gap: 2 }}>
              <T size={12} muted>{WHO[x.source] || x.source} · {stamp(x.created_at)}</T>
              <T size={16} bold>{x.title}</T>
            </View>
            {!actions ? <Pill kind={x.status === "done" ? "good" : x.status === "rejected" ? "plain" : "warn"} text={x.status === "done" ? "Done" : x.status === "rejected" ? "Rejected" : x.status === "working" ? "Claude is on it" : x.kind === "request" ? "Waiting for Claude" : "Approved, with Claude"} /> : null}
          </Row>
          {x.data?.benefit ? <View style={{ backgroundColor: c.accentSoft, borderRadius: 12, paddingVertical: 8, paddingHorizontal: 12 }}><T size={14}><T size={14} bold>Fayda: </T>{x.data.benefit}</T></View> : null}
          {x.body && x.body !== x.title ? <Pressable disabled={!long} onPress={() => setOpen(isOpen ? null : x.id)} style={{ cursor: long ? "pointer" : "default" } as any}>
            <T size={14} numberOfLines={isOpen || !long ? undefined : 4}>{x.body}</T>
            {long ? <T size={13} bold color={c.accent}>{isOpen ? "Show less" : "Read all"}</T> : null}
          </Pressable> : null}
          {x.result ? <View style={{ backgroundColor: c.sunk, borderRadius: 12, padding: 12 }}><T size={12} muted>Result</T><T size={14}>{x.result}</T></View> : null}
          {actions && x.data?.type === "video_review" ? <Row wrap><Btn title="Video dekhein" busy={busy === "v" + x.id} onPress={() => watch(x)} /></Row> : null}
          {actions && OPENS[x.data?.type] ? <Row wrap>
            <Btn kind="primary" big={tapped} title={OPENS[x.data.type].label} onPress={() => { const o = OPENS[x.data.type]; setTarget(o.target, String(x.data[o.key] || "")); go?.(o.screen); }} />
          </Row> : actions ? <Row wrap>
            <Btn kind="primary" big={tapped} title="Approve" busy={busy === x.id} onPress={() => decide(x, true)} />
            <Btn big={tapped} title="Reject" disabled={busy === x.id} onPress={() => decide(x, false)} />
          </Row> : null}
        </Card>
      </Rise>
    );
  };

  return (
    <Screen>
      <View style={{ gap: 4 }}>
        <H1>Approvals & Claude</H1>
        <T muted>The main agent sends you only what is worth your yes, best first. Write below what you want done.</T>
      </View>
      {ps === "unsupported" ? null : ps === "on" ? (
        <Row wrap style={{ alignItems: "center" }}><Pill kind="good" text="Notifications are on for this phone" /><Btn title="Send a test" busy={busy === "push"} onPress={test} /></Row>
      ) : (
        <Card style={{ gap: 8 }}>
          <T size={15} bold>Approve from your phone's notifications</T>
          {ps === "home-screen" ? <T size={14}>On iPhone, notifications work for the app on your Home Screen. In Safari tap Share, then "Add to Home Screen". Open AL-Swati from the new icon, come back to Approvals and tap "Turn on notifications".</T>
            : ps === "blocked" ? <T size={14}>Notifications are blocked for this app. On iPhone: Settings, Notifications, AL-Swati, Allow Notifications. Then open the app again.</T>
            : <><T size={14}>When something waits for your yes, your phone shows it at once. Tap the notification and Approvals opens here.</T><Row><Btn kind="primary" title="Turn on notifications" busy={busy === "push"} onPress={turnOn} /></Row></>}
        </Card>
      )}
      <Card style={{ gap: 10 }}>
        <T size={15} bold>Tell Claude what to do</T>
        <Field multiline value={ask} onChange={setAsk} placeholder="Example: Add a page for Al Narjis district. Or: check why the calculator page lost visitors this week." />
        <Row wrap><Btn kind="primary" title="Send to Claude" busy={busy === "ask"} disabled={!ask.trim()} onPress={send} /><T size={12} muted style={{ flex: 1, minWidth: 200 }}>Claude reads this list every few hours and writes the result back here. Payments, sending messages and deleting stay with you.</T></Row>
      </Card>
      {msg ? <T size={13} color={c.warn}>{msg}</T> : null}
      <Tabs value={tab} onChange={setTab} items={[{ key: "waiting", label: "Waiting for your yes", n: waiting.length }, { key: "claude", label: "With Claude", n: withClaude.length }, { key: "done", label: "Done" }, { key: "agents", label: "Growth agents" }]} />
      {tab === "waiting" ? (waiting.length ? waiting.map((x, i) => card(x, i, true)) : <Empty icon="check" title="Nothing waits for you" text="When an agent or Claude prepares something, it shows here with an Approve button." />) : null}
      {tab === "claude" ? (withClaude.length ? withClaude.map((x, i) => card(x, i, false)) : <Empty icon="inbox" title="Nothing is with Claude" text="Your requests and the proposals you approved show here until Claude finishes them." />) : null}
      {tab === "done" ? (done.length ? done.map((x, i) => card(x, i, false)) : <Empty icon="log" text="Finished items will be listed here with their result." />) : null}
      {tab === "agents" ? <>
        <View style={{ flexDirection: wide ? "row" : "column", gap: 14 }}>
          {([["ideas", "Ideas agent", "3 new ideas every day", state.last_ideas, "New ideas now"], ["ranking", "Ranking agent", "Searches close to page 1, every week", state.last_rank, "Check rankings now"], ["competitor", "Competitor agent", "Who shows for our searches, every week", state.last_comp, "Check competitors now"]] as string[][]).map(([k, name, job, at, btn]) => (
            <Card key={k} style={{ flex: 1, gap: 8 }}>
              <T size={16} bold>{name}</T><T size={13} muted>{job}</T>
              <T size={13}>{at ? `Last run ${stamp(at)}` : "Has not run yet"}</T>
              <Btn title={btn} busy={busy === k} disabled={!!busy && busy !== k} onPress={() => runNow(k)} />
            </Card>))}
        </View>
        {state.error ? <T size={13} color={c.bad}>{state.error}</T> : null}
        {(state.competitors || []).length ? <Fold title="Competitors seen on the web" sub={state.competitors_at ? stamp(state.competitors_at) : undefined} open>
          {(state.competitors as any[]).map((x, i) => (
            <View key={i} style={{ paddingVertical: 8, borderTopWidth: i ? 1 : 0, borderColor: c.line, gap: 2 }}><T size={14} bold>{x.name}{x.site ? <T size={13} muted>  {x.site}</T> : null}</T><T size={13}>{x.strong}</T></View>))}
        </Fold> : null}
      </> : null}
    </Screen>
  );
}
