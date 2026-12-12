// Live measurement: the supervisor stands at the wall with the tape and only talks. He taps the microphone once; after
// that every place he says ("amood 3.2 by 0.6", "deewar 6 by 3 khasam 1") becomes a line in front of him, is said back so
// he hears it is right, and is saved at once. He never presses "save" between places. "Ghalat" takes the last line away,
// "bas" ends the listening. Sending it for approval is one button at the end: that step is never done by voice alone.
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from "expo-speech-recognition";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import React, { useEffect, useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { subAr, subHeard, subKey, useData } from "../lib/data";
import { money, num, r2 } from "../lib/fmt";
import { speechLang } from "../lib/i18n";
import { applyEdits, EDIT_SAID, elemName, namesItem, mArea, mGross, mIsDed, mOpen, mQty, mSized, mValid, measureDoc, quickLine, voiceFix } from "../lib/measure";
import { makeAndShare } from "../lib/pdf";
import { measurePaper, paperHTML } from "../lib/paper";
import { holdRecorder, isRelease, markRecognitionBroken, MIC_FATAL, noteCut, onFingerUp, recordInstead, voiceErrKey } from "../lib/recorder";
import { supabase } from "../lib/supabase";
import { hush, isSpeaking, say, stopListening } from "../lib/talk";
import { Btn, Card, Field, Icon, Row, Select, Sheet, T, useColors } from "../ui";

const n0 = (v: any) => { const x = num(v); return Number.isFinite(x) ? x : 0; };
const area = mArea;
const WORDS = ["خصم", "خصم دروازہ", "خصم کھڑکی", "خصم باب", "خصم شباك", "عمود", "سقف", "جدار", "دیوار", "طول", "عرض", "حدید", "سادہ", "چینل", "شانل", "ضرب", "في", "میٹر", "غلط", "بس"];
const elemWord = (e: any, _lang?: string) => elemName(e, false); // always the Arabic word, whoever is speaking
const UNDO = /(गलत|ग़लत|غلط|ghalat|galat|مٹا|mita|ہٹا|hata|wrong|delete|undo|احذف|امسح|خطأ|کاٹ)/i;
const STOP = /^\s*(बस|bas|بس|khatam|ختم|ho gaya|ہو گیا|خلاص|خلص|finish|done|stop|رک جا|ruk)/i;

/** The sheet's columns, written the way the subcontractors' paper is: item, length, width, length × width. */
const HEAD: [string, number][] = [["#", 0.5], ["البند", 2], ["العدد", 0.8], ["الطول", 1], ["العرض", 1], ["م²", 1.2], ["", 0.5]];
/** The sheet is paper: always white with black writing, in light and dark mode, so it reads in the sun. */
const P = { bg: "#FFFFFF", ink: "#000000", soft: "#3C3C3C", line: "#BDBDBD", head: "#EFEFEF", fresh: "#E3F3E6", dedBg: "#FCE9E7", ded: "#B3261E" };
const CELL: any = { paddingVertical: 8, paddingHorizontal: 6, justifyContent: "center", borderLeftWidth: 1 };

export function LiveMeasure({ init, onClose }: { init?: any; onClose: () => void }) {
  // A talking screen: it listens, answers and writes its messages in the talking language (Abu: Urdu).
  const { d, vlang: lang, role, profile, insert, update, reload, t } = useData(); const c = useColors();
  const L = (en: string, ar: string, ur: string) => (lang === "ar" ? ar : lang === "ur" ? ur : en);
  const projects = (d.projects || []).filter((p: any) => p.status !== "closed");
  const subs: string[] = (d.sub_names || (d.subcontractors || []).map((s: any) => s.name) || []).map((s: any) => (typeof s === "string" ? s : s?.name)).filter(Boolean);
  const [pid, setPid] = useState<string>(init?.project_id || (projects.length === 1 ? projects[0].id : ""));
  const [party, setParty] = useState<string>(init?.party || "");
  const [lines, setLines] = useState<any[]>([]);
  const [on, setOn] = useState(false), [hearing, setHearing] = useState(""), [busy, setBusy] = useState(false), [msg, setMsg] = useState("");
  const [typed, setTyped] = useState(""), [sent, setSent] = useState(false), [sure, setSure] = useState(false), [ending, setEnding] = useState(false);
  const want = useRef(false), queue = useRef<string[]>([]), working = useRef(false), sheetId = useRef<string | null>(null), sys = useRef(""), kept = useRef(""), errs = useRef(0), started = useRef(0), held = useRef(false), pressedAt = useRef(0), buf = useRef(""), partial = useRef("");
  const now = useRef({ pid, party, lines }); now.current = { pid, party, lines };
  const sl = lang === "ur" ? "ur-PK" : lang === "ar" ? "ar-SA" : "en-US";
  const total = r2(lines.reduce((t, l) => t + area(l), 0));
  const part = (k: string) => r2(lines.filter((l) => (l.system || "") === k).reduce((t, l) => t + area(l), 0));
  const sysName = (k: string) => (k === "channel" ? L("C-channel (steel)", "قناة (حديد)", "چینل (حدید)") : k === "wall" ? L("Wall (plain)", "جدار (سادة)", "دیوار (سادہ)") : "");

  // iPhone (web app): the phone's recogniser stops by itself at short pauses, and the stop of an earlier session can come
  // after the next one has begun. Each restart then ended the other one: on, off, on, off while he held the button. On the
  // web the sessions are now counted: only the end of the last open session starts it again, and no new session is started
  // while one is open or still starting. Words heard but not yet final are kept across the restart.
  const WEB = Platform.OS === "web";
  // iPhone web app from the Home Screen: Apple allows no speech recognition there ("service-not-allowed"), which was the
  // real cause of the on-off. There the sound is recorded while he holds and written down by the server when he lets go.
  const rec = useRef(holdRecorder()).current, recording = useRef(false), offUp = useRef<() => void>(() => {}), recAt = useRef(0);
  const [loose, setLoose] = useState(false); // the phone cut the hold short: recording goes on until the finger comes up or the button is tapped
  const open = useRef(0), pending = useRef(0), trace = useRef<string[]>([]), t0 = useRef(0), restarts = useRef(0);
  const note = (s: string) => { if (WEB && trace.current.length < 150) trace.current.push(`${((Date.now() - t0.current) / 1000).toFixed(2)} ${s}`); };
  const listen = () => {
    if (!want.current) return;
    if (WEB && (open.current > 0 || (pending.current && Date.now() - pending.current < 2500))) { note(`listen skipped (open ${open.current})`); return; }
    if (WEB) pending.current = Date.now();
    note("start()");
    try { ExpoSpeechRecognitionModule.start({ lang: speechLang(lang), interimResults: true, continuous: true, contextualStrings: [...WORDS, ...subs].slice(0, 100) } as any); setOn(true); }
    catch (e: any) { pending.current = 0; note(`start failed: ${e?.message || e}`); /* already listening */ }
  };
  /** Say it aloud. The microphone stays off until he taps it for the next place. */
  const tell = (text: string) => { setMsg(text); say(text, { language: sl }); };
  // Every change is kept, so "ghalat" takes back the last thing done: the last sentence's lines, or the last correction.
  const hist = useRef<any[][]>([]);
  const keep = () => { hist.current = [...hist.current.slice(-19), now.current.lines]; };
  /** One row said back the way it stands: "3: 5 عمود 4.2 × 2 = 42". */
  const desc = (l: any) => `${mIsDed(l) ? L("deduction ", "خصم ", "خصم ") : ""}${mQty(l) > 1 ? mQty(l) + " " : ""}${l.element || l.place || ""} ${mSized(l) ? `${l.l} × ${l.w}` : ""} = ${money(mGross(l))}`.replace(/\s+/g, " ").trim();

  const save = async (next: any[], status = "draft") => {
    const { pid: P, party: W } = now.current;
    if (!P) { setMsg(L("Choose the project.", "اختر المشروع.", "پراجیکٹ چنیں۔")); return false; }
    const row: any = { project_id: P, kind: "measure", party: String(W || "").trim(), lines: next, total: r2(next.reduce((t, l) => t + area(l), 0)), status, heard: next.map((l) => l.heard).filter(Boolean).join(" | ").slice(0, 3000) || null, updated_at: new Date().toISOString(), ...(status === "final" ? { final_at: new Date().toISOString() } : {}) };
    try {
      if (sheetId.current) await update("site_sheets", sheetId.current, row);
      else { const r = await insert("site_sheets", row); sheetId.current = r.data?.id || null; }
      return true;
    } catch (e: any) { setMsg(e.message); return false; }
  };

  /** A line the reader sent, in the sheet's own shape. The fixing (wall / C-channel) carries on until he names another. */
  const toLine = (l: any, text: string) => { if (l.system) sys.current = l.system; return { ...(l.ded ? { ded: true } : {}), ...(n0(l.m2) > 0 ? { m2: n0(l.m2) } : {}), place: l.place || "", element: elemWord(l.element, "ar"), qty: n0(l.qty) > 1 ? n0(l.qty) : 1, l: l.l, w: l.w, deduct: n0(l.deduct) || 0, system: l.system || sys.current || "", photo: "", heard: text }; };
  const handle = async (text: string) => {
    const short = text.trim().length < 40;
    if (short && STOP.test(text)) { want.current = false; stopListening(); setOn(false); const T = r2(now.current.lines.reduce((t, l) => t + area(l), 0)); setMsg(""); say(L(`Stopped. ${now.current.lines.length} lines, ${money(T)} square metres. Check them, then press Final.`, `توقفت. ${now.current.lines.length} بنود، ${money(T)} متر مربع. راجعها ثم اضغط نهائي.`, `رک گیا۔ ${now.current.lines.length} لائنیں، ${money(T)} میٹر۔ دیکھ کر فائنل دبائیں۔`), { language: sl }); return; }
    // "ghalat / hata do" alone takes back the last entry; with a number, a line or an item named it is a correction of that row.
    if (short && UNDO.test(text) && !/\d/.test(voiceFix(text)) && !/(line|row|number|لائن|سطر|نمبر|लाइन|नंबर|wala|wali|wale|والا|والی|والے|वाला|वाली)/i.test(text) && !namesItem(text)) {
      const cur = now.current.lines; if (!cur.length) { tell(L("Nothing to remove.", "لا يوجد ما يحذف.", "ہٹانے کو کچھ نہیں۔")); return; }
      const back = hist.current.pop(); const next = back && back.length <= cur.length + 50 ? back : cur.slice(0, -1); setLines(next); now.current.lines = next; if (!(await save(next))) return;
      tell(L(`Last entry taken back. Total ${money(r2(next.reduce((t, l) => t + area(l), 0)))}.`, `أُلغي آخر إدخال. المجموع ${money(r2(next.reduce((t, l) => t + area(l), 0)))}.`, `آخری اندراج واپس لے لیا۔ کل ${money(r2(next.reduce((t, l) => t + area(l), 0)))} میٹر۔`)); return;
    }
    // On this page "qisam / قسم" is always the microphone mishearing "khasam / خصم" (deduction): it is put right before reading.
    const fixed = voiceFix(text);
    // A correction ("line 3 delete", "5 amood wale 4 kar do") is read together with the rows already written, so the right row changes.
    if (now.current.lines.length && EDIT_SAID.test(fixed)) {
      const strip = (l: any) => ({ element: l.element || "", place: l.place || "", qty: mQty(l), l: n0(l.l), w: n0(l.w), ...(n0(l.m2) > 0 ? { m2: n0(l.m2) } : {}), ...(mIsDed(l) ? { ded: true } : {}), system: l.system || "" });
      const { data, error } = await supabase.functions.invoke("site", { body: { action: "edit", kind: "measure", text: fixed, lang, names: subHeard(d, subs).slice(0, 80), lines: now.current.lines.map(strip) } });
      if (error || (data as any)?.error) throw new Error((data as any)?.error || error?.message);
      const r = applyEdits(now.current.lines, (data as any).ops || [], "measure", (l: any) => toLine(l, text));
      r.lines = r.lines.map((l: any) => ({ ...l, element: elemWord(l.element, "ar") })).filter((l: any) => mValid(l) || mOpen(l));
      if (!r.changed.length && !r.removed.length && !r.added.length) { tell((data as any).ask || L("Which line? Say its number, for example: line 3.", "أي بند؟ قل رقمه، مثلًا: البند 3.", "کون سی لائن؟ نمبر بولیں، جیسے: لائن 3۔")); return; }
      keep(); setLines(r.lines); now.current.lines = r.lines;
      if (!(await save(r.lines))) return;
      const T = r2(r.lines.reduce((t, l) => t + area(l), 0));
      const parts = [
        ...r.changed.map((n) => `${L("Line", "البند", "لائن")} ${n}: ${desc(r.lines[n - 1 - r.removed.filter((x) => x < n).length] || {})}`),
        ...r.removed.map((n) => L(`Line ${n} removed`, `حُذف البند ${n}`, `لائن ${n} ہٹا دی`)),
        ...(r.added.length ? [L(`${r.added.length} added`, `أضيف ${r.added.length}`, `${r.added.length} نئی لائن`)] : []),
      ];
      tell(`${parts.join("۔ ")}۔ ${L("Total", "المجموع", "کل")} ${money(T)}`); return;
    }
    // A plain entry is read on the phone at once; only a sentence with a name, a place or anything unclear goes to the server.
    const quick = quickLine(fixed);
    let r: any;
    if (quick) r = { party: "", lines: [quick] };
    else {
      const { data, error } = await supabase.functions.invoke("site", { body: { kind: "measure", text: fixed, lang, names: subHeard(d, subs).slice(0, 80) } });
      if (error || (data as any)?.error) throw new Error((data as any)?.error || error?.message);
      r = data as any;
    }
    const said = r.party ? subKey(d, r.party) || subs.find((x) => x.toLowerCase() === String(r.party).toLowerCase()) : "";
    if (said && now.current.party && said !== now.current.party) switchParty(said);
    if (r.party && !now.current.party) { const hit = said || String(r.party); setParty(hit); now.current.party = hit; }
    // A new subcontractor ("naya sub contractor hai, naam Rahman"): his own sheet starts, even when another one was chosen.
    const np = String(r.party || "").trim();
    if (np && !said && r.new_party && now.current.party && np.toLowerCase() !== String(now.current.party).toLowerCase()) switchParty(np);
    const heardParty = np && r.new_party ? L(`New subcontractor: ${np}. `, `مقاول جديد: ${np}. `, `نیا ٹھیکیدار: ${np}۔ `) : "";
    // One size only: the place waits for its other size; a later single size fills the place that is waiting for it.
    let cur = [...now.current.lines]; const done: number[] = [], waiting: any[] = [], got: any[] = [];
    for (const l of (r.lines || []).map((x: any) => toLine(x, text))) {
      if (mOpen(l)) {
        const v = n0(l.l) || n0(l.w);
        let k = -1; for (let i = cur.length - 1; i >= 0; i--) if (mOpen(cur[i]) && (!l.element || !cur[i].element || l.element === cur[i].element)) { k = i; break; }
        if (k >= 0) {
          const o = cur[k], n: any = { ...o, ...(n0(o.l) > 0 ? { w: v } : { l: v }), heard: [o.heard, text].filter(Boolean).join(" + ") };
          if (mQty(l) > 1 && mQty(o) <= 1) n.qty = mQty(l);
          cur[k] = n; done.push(k);
        } else { const w = { ...l, l: n0(l.l), w: n0(l.w) }; waiting.push(w); }
      } else if (mValid(l)) got.push(l);
    }
    if (done.length || waiting.length) {
      keep(); const next = [...cur, ...got, ...waiting]; setLines(next); now.current.lines = next;
      if (!(await save(next))) return;
      const T = r2(next.reduce((t, l) => t + area(l), 0));
      const said1 = [
        ...done.map((k) => { const l = next[k]; return `${mQty(l) > 1 ? mQty(l) + " " : ""}${l.element || l.place || L("line " + (k + 1), "البند " + (k + 1), "لائن " + (k + 1))} ${l.l} ${L("by", "في", "ضرب")} ${l.w}، ${money(mGross(l))}`; }),
        ...got.map((l: any) => `${mIsDed(l) ? L("deduction ", "خصم ", "خصم ") : ""}${l.element || l.place || ""}${mSized(l) ? ` ${l.l} ${L("by", "في", "ضرب")} ${l.w}` : ""}، ${money(mGross(l))}`),
        ...waiting.map((l: any) => n0(l.w) > 0
          ? L(`${l.element || "line"} width ${l.w} written. Say the length when it is measured`, `${l.element || "البند"} عرض ${l.w} كُتب. قل الطول عند قياسه`, `${l.element || "لائن"} عرض ${l.w} لکھ لیا۔ طول ناپ کر بتائیں`)
          : L(`${l.element || "line"} length ${l.l} written. Say the width when it is measured`, `${l.element || "البند"} طول ${l.l} كُتب. قل العرض عند قياسه`, `${l.element || "لائن"} طول ${l.l} لکھ لیا۔ عرض ناپ کر بتائیں`)),
      ];
      tell(`${heardParty}${said1.join("۔ ")}۔ ${L("Total", "المجموع", "کل")} ${money(T)}`); return;
    }
    if (!got.length) { tell(/\d/.test(text) ? L("I heard one size only. Say it with a word between: 3 zarb 3, or tool 3 ardh 3.", "سمعت مقاسًا واحدًا فقط. قلها هكذا: 3 ضرب 3، أو طول 3 عرض 3.", "صرف ایک ناپ سنا۔ ایسے بولیں: 3 ضرب 3، یا طول 3 عرض 3۔") : L(`Ready${now.current.party ? ", " + now.current.party : ""}. Say each place.`, `جاهز${now.current.party ? "، " + now.current.party : ""}. قل كل مكان.`, `تیار${now.current.party ? "، " + now.current.party : ""}۔ ہر جگہ بولتے جائیں۔`)); return; }
    keep(); const next = [...now.current.lines, ...got]; setLines(next); now.current.lines = next;
    if (!(await save(next))) return; // the reason it was not saved stays on the screen instead of a read-back that sounds like success
    const T = r2(next.reduce((t, l) => t + area(l), 0));
    const back = got.map((l: any) => { const sized = n0(l.l) > 0 && n0(l.w) > 0; return `${mIsDed(l) ? L("deduction ", "خصم ", "خصم ") : ""}${mQty(l) > 1 ? mQty(l) + " " : ""}${l.element || l.place || ""}${sized ? ` ${l.l} ${L("by", "في", "ضرب")} ${l.w}` : ""}${n0(l.deduct) ? ` ${L("minus", "خصم", "خصم")} ${l.deduct}` : ""}، ${money(mGross(l))}`; }).join("۔ ");
    tell(`${heardParty}${back}۔ ${L("Total", "المجموع", "کل")} ${money(T)}`); // no questions while he measures: the place is written, said back, and he goes on
  };
  const pump = async () => {
    if (working.current) return;
    const text = queue.current.shift(); if (!text) return;
    working.current = true; setBusy(true);
    try { await handle(text); } catch { tell(L("Not understood. Say it again.", "لم أفهم. قلها مرة أخرى.", "سمجھ نہیں آیا۔ دوبارہ بولیں۔")); }
    working.current = false; setBusy(false);
    if (queue.current.length) pump();
  };

  // Hold to talk: while the button is held, everything heard is collected; when he lets go, that is one entry.
  const flush = () => { const t = (buf.current + " " + partial.current).trim(); buf.current = ""; partial.current = ""; kept.current = ""; setHearing(""); if (t) { queue.current.push(t); pump(); } };
  useSpeechRecognitionEvent("result", (e: any) => {
    if (isSpeaking()) return; // its own voice is never written down
    if (WEB && pending.current) { pending.current = 0; if (!open.current) open.current = 1; } // it is listening, even if the phone never said "start"
    let tr: string = String(e.results?.[0]?.transcript ?? "").trim(); if (!tr) return;
    if (kept.current && tr.startsWith(kept.current)) tr = tr.slice(kept.current.length).trim(); // some phones repeat everything said so far
    if (!tr) return;
    if (e.isFinal) { kept.current = (kept.current + " " + tr).trim(); buf.current = (buf.current + " " + tr).trim(); partial.current = ""; setHearing(buf.current); if (!held.current) flush(); }
    else { partial.current = tr; setHearing((buf.current + " " + tr).trim()); }
  });
  useSpeechRecognitionEvent("start", () => { pending.current = 0; open.current += 1; note(`started (open ${open.current})`); });
  useSpeechRecognitionEvent("end", () => {
    if (recording.current) return;
    if (WEB) {
      if (pending.current && open.current === 0 && Date.now() - pending.current < 400) { note("end of an earlier session (ignored)"); return; }
      pending.current = 0; open.current = Math.max(0, open.current - 1); note(`end (open ${open.current}, held ${held.current})`);
      if (open.current > 0) return; // an earlier session ended; the newer one is still listening
      if (partial.current) { buf.current = (buf.current + " " + partial.current).trim(); partial.current = ""; }
      kept.current = "";
      if (held.current) { restarts.current += 1; setTimeout(() => { if (held.current) listen(); }, 120); return; }
      setOn(false); want.current = false; flush(); return;
    }
    if (Date.now() - started.current < 500 && held.current) return; // the end of an earlier page, not of this hold
    kept.current = "";
    if (held.current) { setTimeout(() => { if (held.current) listen(); }, 150); return; } // the phone stopped by itself in a pause: keep listening while he holds
    setOn(false); want.current = false; flush();
  });
  useSpeechRecognitionEvent("error", (e: any) => {
    if (recording.current) return;
    if (WEB && MIC_FATAL.includes(e?.error)) { // speech recognition cannot run on this phone: from now on the sound is recorded
      note(`error ${e?.error} → recording instead`); markRecognitionBroken(); want.current = false;
      if (held.current) startRec(); // still held: carry on by recording
      else { setOn(false); setMsg(L("Hold the button and say it again.", "اضغط مطولًا وقلها مرة أخرى.", "بٹن دبا کر رکھیں اور دوبارہ بولیں۔")); }
      return;
    }
    if (WEB) {
      note(`error ${e?.error || ""} ${e?.message || ""}`.trim()); pending.current = 0;
      // "end" follows an error and starts it again; if a phone does not send it, it is started again here
      if (held.current && (e?.error === "no-speech" || e?.error === "aborted")) { setTimeout(() => { if (held.current && open.current === 0 && !pending.current) listen(); }, 700); return; }
      if (e?.error === "aborted") return; // an earlier session that was ended on purpose
    }
    if (e?.error === "aborted" && Date.now() - started.current < 500) return;
    kept.current = "";
    if (held.current && (e?.error === "no-speech" || e?.error === "aborted")) { setTimeout(() => { if (held.current) listen(); }, 300); return; }
    setOn(false); want.current = false;
    if (buf.current || partial.current) { flush(); return; }
    if (e?.error !== "aborted" && e?.error !== "no-speech") setMsg(L("Not heard. Hold the button and say it again.", "لم أسمع. اضغط مطولًا وقلها مرة أخرى.", "سنائی نہیں دیا۔ بٹن دبا کر رکھیں اور دوبارہ بولیں۔"));
  });
  useEffect(() => {
    activateKeepAwakeAsync("measure").catch(() => {});
    (async () => {
      if (!init?.text) return;
      queue.current.push(String(init.text)); pump();
    })();
    return () => { want.current = false; stopListening(); offUp.current(); rec.cancel(); hush(); try { deactivateKeepAwake("measure"); } catch { /* was not on */ } };
  }, []);

  const stopRec = () => {
    if (!recording.current) return;
    offUp.current(); offUp.current = () => {}; recording.current = false; held.current = false; setLoose(false); setOn(false); note("recording stopped");
    if (Date.now() - recAt.current < 350) { rec.cancel(); setMsg(L("Hold the button while you talk. Let go when done.", "اضغط مطولًا وأنت تتكلم، واترك عند الانتهاء.", "بولتے وقت بٹن دبا کر رکھیں۔ بات ختم ہو تو چھوڑ دیں۔")); return; }
    setBusy(true);
    rec.text(lang, [...WORDS, ...subs]).then((tr) => {
      note(`written: ${tr}`);
      if (!tr) { setMsg(L("Not heard. Hold the button and say it again.", "لم أسمع. اضغط مطولًا وقلها مرة أخرى.", "سنائی نہیں دیا۔ بٹن دبا کر رکھیں اور دوبارہ بولیں۔")); return; }
      buf.current = tr; partial.current = ""; flush();
    }).catch((e) => { note(`hear failed: ${e?.message || e}`); setMsg(t(voiceErrKey(e))); }) // the failure itself is noted in the admin inbox by the recorder
      .finally(() => { if (!working.current) setBusy(false); });
  };
  const startRec = () => {
    recording.current = true; recAt.current = Date.now(); setLoose(false); setOn(true); note("recording");
    offUp.current(); offUp.current = onFingerUp(() => stopRec()); // the finger comes up, wherever it is by then
    const at = recAt.current; setTimeout(() => { if (recording.current && recAt.current === at) stopRec(); }, 90000);
    rec.start().then((code) => { // could not start (e.g. the phone first asked for the microphone): say why
      if (!code || !recording.current || recAt.current !== at) return;
      note(`start: ${code}`); offUp.current(); offUp.current = () => {}; recording.current = false; held.current = false; setLoose(false); setOn(false); setMsg(t(voiceErrKey(code)));
    });
  };
  const pressIn = async () => {
    if (recording.current) { stopRec(); return; } // a tap while it records (after the phone cut the hold short): done
    held.current = true; pressedAt.current = Date.now(); hush(); setMsg(""); buf.current = ""; partial.current = ""; kept.current = "";
    trace.current = []; t0.current = Date.now(); restarts.current = 0; note("press");
    if (recordInstead()) { startRec(); return; }
    recording.current = false;
    const p = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!p.granted) { held.current = false; setMsg(L("Allow the microphone for this app.", "اسمح بالميكروفون لهذا التطبيق.", "اس ایپ کو مائیک کی اجازت دیں۔")); return; }
    if (!held.current) return; // he already let go (the permission question was on the screen)
    stopListening(); await new Promise((r) => setTimeout(r, 150)); // anything left listening from another page is ended first
    if (!held.current) return;
    if (WEB) { open.current = 0; pending.current = 0; }
    want.current = true; started.current = Date.now(); listen();
  };
  const pressOut = (e?: any) => {
    const short = Date.now() - pressedAt.current < 350;
    if (recording.current) { if (isRelease(e)) stopRec(); else { setLoose(true); note(`cut by ${e?.nativeEvent?.type}`); noteCut(e, "measure"); } return; }
    if (!held.current) return; // a tap that stopped a recording, or the microphone was not allowed
    held.current = false; note("let go");
    if (WEB && !short) setTimeout(() => { // a hold that restarted or failed is written down, so it can be fixed (admin only)
      if (restarts.current < 2 && !trace.current.some((x) => /error|failed/.test(x))) return;
      const nav: any = (globalThis as any).navigator || {};
      supabase.from("agent_inbox").insert({ source: "app", kind: "debug", area: "voice", status: "done", title: `Mic trace: ${restarts.current} restarts in one hold`, body: trace.current.join("\n"), data: { ua: nav.userAgent || "", standalone: nav.standalone ?? null, lang: speechLang(lang), heard: (buf.current + " " + partial.current).trim().slice(0, 300) } }).then(() => {}, () => {});
    }, 2500);
    if (short && !buf.current && !partial.current) { want.current = false; stopListening(); setOn(false); setMsg(L("Hold the button while you talk. Let go when done.", "اضغط مطولًا وأنت تتكلم، واترك عند الانتهاء.", "بولتے وقت بٹن دبا کر رکھیں۔ بات ختم ہو تو چھوڑ دیں۔")); return; }
    try { ExpoSpeechRecognitionModule.stop(); } catch { /* already stopped */ }
    // If the phone never reports the end, what was heard is still written.
    setTimeout(() => { if (!held.current && (buf.current || partial.current)) { setOn(false); want.current = false; flush(); } }, 1500);
  };
  const switchParty = (v: string) => {
    if (v === now.current.party) return;
    if (now.current.lines.length && now.current.party) {
      const was = now.current.party; sheetId.current = null; sys.current = ""; setLines([]); now.current.lines = [];
      if (sent) { setSent(false); setMsg(""); } else setMsg(L(`${was}'s sheet is kept as a draft under Orders & measurements. New sheet: ${v || "—"}.`, `ورقة ${was} محفوظة كمسودة في الطلبات والقياسات. ورقة جديدة: ${v || "—"}.`, `${was} کی شیٹ ڈرافٹ میں محفوظ ہے (آرڈر / پیمائش)۔ نئی شیٹ: ${v || "—"}۔`));
    }
    setParty(v); now.current.party = v;
  };
  const pdf = async () => {
    const paper = measurePaper(now.current.lines, subAr(d, now.current.party), projects.find((p: any) => p.id === now.current.pid)?.name || "");
    try { await makeAndShare({ title: paper.title } as any, paperHTML(paper, profile.name)); } catch (e: any) { setMsg(e.message); }
  };
  const addTyped = () => { const t = typed.trim(); if (!t) return; setTyped(""); queue.current.push(t); pump(); };
  const removeAt = async (i: number) => { keep(); const next = lines.filter((_, j) => j !== i); setLines(next); now.current.lines = next; await save(next); };
  const finish = async () => {
    if (!sure) { setSure(true); return; }
    setSure(false);
    if (!String(party || "").trim()) { setMsg(L("Choose the subcontractor.", "اختر المقاول.", "ٹھیکیدار چنیں۔")); return; }
    if (!lines.length) { setMsg(L("Add at least one line.", "أضف بندًا واحدًا على الأقل.", "کم از کم ایک لائن ڈالیں۔")); return; }
    const wait = lines.findIndex(mOpen);
    if (wait >= 0) { const l = lines[wait]; setMsg(n0(l.w) > 0 ? L(`Line ${wait + 1} has no length yet. Say it, or remove the line.`, `البند ${wait + 1} بلا طول بعد. قله أو احذف البند.`, `لائن ${wait + 1} کا طول ابھی نہیں۔ بتائیں یا لائن ہٹا دیں۔`) : L(`Line ${wait + 1} has no width yet. Say it, or remove the line.`, `البند ${wait + 1} بلا عرض بعد. قله أو احذف البند.`, `لائن ${wait + 1} کا عرض ابھی نہیں۔ بتائیں یا لائن ہٹا دیں۔`)); return; }
    want.current = false; stopListening(); setOn(false); setEnding(true);
    if (await save(lines, "final")) { await reload(["site_sheets"]); setSent(true); const m = role === "supervisor" ? L("Sent for approval. The m² are added when Abu or the owner approves.", "أُرسل للاعتماد. تضاف الأمتار بعد الموافقة.", "منظوری کے لیے بھیج دیا۔ منظوری کے بعد میٹر جڑیں گے۔") : L("Saved as final. Open it under Orders & measurements to approve.", "حُفظ نهائيًا. افتحه من الطلبات والقياسات للاعتماد.", "فائنل محفوظ۔ آرڈر اور پیمائش میں کھول کر منظور کریں۔"); setMsg(m); say(m, { language: sl }); await pdf(); }
    setEnding(false);
  };

  return (
    <Sheet open onClose={() => { want.current = false; stopListening(); hush(); reload(["site_sheets"]); onClose(); }} title={L("Measurement sheet", "ورقة القياس", "پیمائش کی شیٹ")}>
      <View style={{ gap: 12 }}>
        <Row wrap>
          <Select label={L("Project", "المشروع", "پراجیکٹ")} value={pid} onChange={(v: string) => setPid(v)} options={[{ value: "", label: "—" }, ...projects.map((p: any) => ({ value: p.id, label: p.name }))]} />
          {subs.length ? <Select label={L("Subcontractor", "المقاول", "ٹھیکیدار")} value={party} onChange={switchParty} options={[{ value: "", label: "—" }, ...[...new Set([...subs, ...(party ? [party] : [])])].map((s) => ({ value: s, label: subAr(d, s) }))]} />
            : <Field label={L("Subcontractor", "المقاول", "ٹھیکیدار")} value={party} onChange={(v: string) => { setParty(v); now.current.party = v; }} />}
        </Row>
        {!sent ? <Row style={{ alignItems: "center", gap: 12 }}>
          <Pressable accessibilityRole="button" onPressIn={pressIn} onPressOut={pressOut} delayLongPress={100000} {...({ dataSet: { hold: "1" } } as any)} style={({ pressed }) => ({ ...({ touchAction: "none" } as any), width: 84, height: 84, borderRadius: 42, borderWidth: 5, borderColor: on ? c.bad : c.accent, backgroundColor: on ? c.badSoft : c.surface, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.8 : 1 })}>
            <Icon name={on ? "stop" : "mic"} size={38} color={on ? c.bad : c.accent} />
          </Pressable>
          <View style={{ flex: 1, gap: 2 }}>
            <T bold size={17}>{busy ? L("Writing…", "أكتب…", "لکھ رہا ہوں…") : on ? (loose ? L("Listening… tap the button when done", "أسمع… اضغط الزر عند الانتهاء", "سن رہا ہوں… بات ختم ہو تو بٹن دبائیں") : L("Listening… let go when done", "أسمع… اترك عند الانتهاء", "سن رہا ہوں… بات ختم ہو تو چھوڑ دیں")) : L("Hold and talk. Let go when done.", "اضغط مطولًا وتكلم، واترك عند الانتهاء", "دبا کر رکھیں اور بولیں۔ چھوڑیں تو رک جائے گا")}</T>
            {hearing ? <T muted size={15}>{hearing}</T> : <T muted size={13}>{L("\"Ghalat\" removes the last line. \"Bas\" stops.", "\"غلط\" يحذف آخر بند. \"بس\" يوقف.", "«غلط»: آخری لائن ہٹے گی۔ «بس»: رک جائے گا۔")}</T>}
          </View>
        </Row> : null}
        {msg ? <T center color={c.warn} size={16}>{msg}</T> : null}
        <View style={{ borderWidth: 1, borderColor: P.line, borderRadius: 10, overflow: "hidden", backgroundColor: P.bg }}>
          <Row style={{ backgroundColor: P.head, paddingVertical: 10, paddingHorizontal: 8, alignItems: "center", gap: 0 }}>
            <View style={{ flex: 1 }}><T color={P.ink} bold size={20}>المجموع</T>{lines.some(mIsDed) ? <T size={13} color={P.ded}>خصم: {money(r2(lines.filter(mIsDed).reduce((t, l) => t + area(l), 0)))}</T> : null}</View><T color={P.ink} bold size={24}>{money(total)} m²</T>
          </Row>
          {lines.some((l) => l.system) ? <T color={P.soft} size={13} style={{ paddingHorizontal: 8, paddingVertical: 4 }}>{["wall", "channel", ""].filter((k) => part(k) > 0).map((k) => `${k === "channel" ? "حديد" : k === "wall" ? "سادة" : "—"}: ${money(part(k))}`).join("   ·   ")}</T> : null}
          <Row style={{ backgroundColor: P.head, borderTopWidth: 1, borderColor: P.line, gap: 0 }}>
            {HEAD.map(([h, fx], i) => <View key={i} style={[CELL, { flex: fx, borderColor: P.line }]}><T color={P.ink} bold size={13}>{h}</T></View>)}
          </Row>
          {lines.map((l, i) => ({ l, i })).reverse().map(({ l, i }) => (
            <Row key={i} style={{ borderTopWidth: 1, borderColor: P.line, gap: 0, alignItems: "stretch", backgroundColor: mIsDed(l) ? P.dedBg : i === lines.length - 1 ? P.fresh : P.bg }}>
              <View style={[CELL, { flex: HEAD[0][1], borderColor: P.line }]}><T color={P.soft} size={14}>{i + 1}</T></View>
              <View style={[CELL, { flex: HEAD[1][1], borderColor: P.line }]}><T bold size={16} color={mIsDed(l) ? P.ded : P.ink}>{[mIsDed(l) ? "خصم" : "", l.element, l.place].filter(Boolean).join(" - ") || "—"}</T>{l.system ? <T color={P.soft} size={12}>{l.system === "channel" ? "حديد" : "سادة"}</T> : null}</View>
              <View style={[CELL, { flex: HEAD[2][1], borderColor: P.line }]}><T color={P.ink} size={16}>{String(mQty(l))}</T></View>
              <View style={[CELL, { flex: HEAD[3][1], borderColor: P.line }]}><T color={mOpen(l) && !(n0(l.l) > 0) ? P.ded : P.ink} size={16}>{n0(l.l) > 0 ? String(l.l) : mOpen(l) ? "?" : ""}</T></View>
              <View style={[CELL, { flex: HEAD[4][1], borderColor: P.line }]}><T color={mOpen(l) && !(n0(l.w) > 0) ? P.ded : P.ink} size={16}>{n0(l.w) > 0 ? String(l.w) : mOpen(l) ? "?" : ""}</T></View>
              <View style={[CELL, { flex: HEAD[5][1], borderColor: P.line }]}><T bold size={16} color={mIsDed(l) ? P.ded : P.ink}>{money(area(l))}</T>{n0(l.deduct) ? <T color={P.soft} size={12}>خصم {String(l.deduct)}</T> : null}</View>
              <Pressable accessibilityRole="button" accessibilityLabel="remove" disabled={sent} onPress={() => removeAt(i)} style={[CELL, { flex: HEAD[6][1], borderColor: P.line, borderLeftWidth: 0, borderRightWidth: 0, alignItems: "center" }]}><T color={P.ded} size={16}>{sent ? "" : "✕"}</T></Pressable>
            </Row>))}
          {!lines.length ? <T color={P.soft} style={{ padding: 10 }}>{L("Nothing yet. Example: \"Zar, hadeed, amood 3.2 by 0.6\"", "لا شيء بعد. مثال: \"زر، حديد، عمود 3.2 في 0.6\"", "ابھی کچھ نہیں۔ مثال: «عمود 3 اشاریہ 20 ضرب 0 اشاریہ 60»")}</T> : null}
        </View>
        {!sent ? <Row wrap style={{ alignItems: "flex-end" }}>
          <View style={{ flex: 1, minWidth: 180 }}><Field label={L("Or type one place", "أو اكتب مكانًا", "یا ایک جگہ لکھیں")} value={typed} onChange={setTyped} /></View>
          <Btn title={L("Add", "أضف", "ڈالیں")} disabled={!typed.trim() || busy} onPress={addTyped} />
        </Row> : null}
        {!sent ? <Btn big kind="primary" title={sure ? L("Tap again: this is final", "اضغط مرة أخرى: نهائي", "دوبارہ دبائیں: یہ فائنل ہے") : role === "supervisor" ? L("Final: send for approval", "نهائي: أرسل للاعتماد", "فائنل: منظوری کے لیے بھیجیں") : L("Final", "نهائي", "فائنل")} busy={ending} disabled={!lines.length} onPress={finish} style={{ alignSelf: "stretch" }} /> : <Btn big kind="primary" title="PDF" onPress={pdf} style={{ alignSelf: "stretch" }} />}
      </View>
    </Sheet>
  );
}
