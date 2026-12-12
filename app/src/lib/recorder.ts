// Voice by recording, where the phone's own speech recognition cannot run.
// On an iPhone, a web app opened from the Home Screen is not allowed to use speech recognition (only Safari is):
// it fails at once with "service-not-allowed", so the button went on and off, or showed "Voice was not clear".
// There the app records the sound while the button is held, and when it is let go the server ("hear") writes the words down.
// The microphone itself works in Home Screen web apps, so this needs nothing from the person except "Allow" once.
import { Platform } from "react-native";
import { supabase } from "./supabase";

const G: any = globalThis as any;
const KEY = "alswati.voice.record";
let broken = (() => { try { return G.localStorage?.getItem(KEY) === "1"; } catch { return false; } })();
let rec: any = null, chunks: Blob[] = [], startedAt = 0, gen = 0; // gen: a newer press or a cancel makes an older start void

/** The browser can record sound (web only; the installed Android/iPhone apps use the phone's recognition). */
export const canRecord = () => Platform.OS === "web" && !!G.navigator?.mediaDevices?.getUserMedia && typeof G.MediaRecorder !== "undefined";
/** iPhone/iPad web app opened from the Home Screen. */
export const iosHomeApp = () => Platform.OS === "web" && !!G.navigator?.standalone;
const hasRecognition = () => !!(G.SpeechRecognition || G.webkitSpeechRecognition);
/** Record instead of using the phone's speech recognition. */
export const recordInstead = () => canRecord() && (broken || iosHomeApp() || !hasRecognition());
/** Errors after which speech recognition cannot work on this phone; from then on the app records instead. */
export const MIC_FATAL = ["not-allowed", "service-not-allowed", "language-not-supported", "audio-capture"];
export function markRecognitionBroken() { broken = true; try { G.localStorage?.setItem(KEY, "1"); } catch { /* private mode */ } }

function release(s: any) { try { s?.getTracks?.().forEach((t: any) => t.stop()); } catch { /* already stopped */ } } // the iPhone's orange microphone dot goes off

// A fresh microphone for every hold, closed again when it ends (keeping one open was tried: on the iPhone it went
// silent after the "Allow microphone?" popup and every recording came back empty). That popup comes on the first press
// after the app is opened and takes the finger off the button, so that press only gets the microphone allowed: he is told
// "Microphone is ready", and from then on each hold starts recording at once (iOS asks only once while the app is open).
let stream: any = null, info: Record<string, any> = {};
try { G.document?.addEventListener?.("visibilitychange", () => { if (G.document.visibilityState === "hidden") cancelRecording(); }); } catch { /* not web */ }
const trackInfo = (s: any) => (s?.getAudioTracks?.() || []).map((t: any) => `${t.readyState}${t.muted ? " muted" : ""}${t.enabled ? "" : " disabled"}`).join(",");

export async function startRecording() {
  cancelRecording(); const my = gen;
  let blurred = false; const onBlur = () => { blurred = true; }; G.addEventListener?.("blur", onBlur);
  const t = Date.now(); let s: any;
  try { s = await G.navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
  finally { G.removeEventListener?.("blur", onBlur); }
  if (my !== gen) { release(s); throw new Error("superseded"); } // he let go (or pressed again) while the phone was getting ready
  if (blurred && Date.now() - t > 400) { release(s); throw new Error("mic-ready"); } // the phone asked "Allow microphone?" (someone tapped Allow): the finger is no longer on the button
  const MR = G.MediaRecorder;
  const type = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"].find((x) => { try { return MR.isTypeSupported?.(x); } catch { return false; } });
  const r = new MR(s, type ? { mimeType: type } : undefined);
  info = { open_ms: Date.now() - t, type: r.mimeType || type || "", track_start: trackInfo(s), parts: 0, errors: "" };
  chunks = []; r.ondataavailable = (e: any) => { info.parts++; if (e.data?.size) chunks.push(e.data); };
  r.onerror = (e: any) => { info.errors += String(e?.error?.name || e?.error || e?.name || "error") + " "; };
  r.start(); rec = r; stream = s; startedAt = Date.now();
}
export function cancelRecording() {
  gen++; const r = rec, s = stream; rec = null; stream = null; chunks = [];
  try { if (r && r.state !== "inactive") { r.ondataavailable = null; r.stop(); } } catch { /* stopped */ }
  release(s);
}
function stopRecording(): Promise<{ blob: Blob; ms: number } | null> {
  const r = rec, s = stream; rec = null; stream = null;
  if (!r) { release(s); return Promise.resolve(null); }
  info.track_stop = trackInfo(s); info.state_stop = r.state;
  return new Promise((done) => {
    let over = false;
    const end = () => { if (over) return; over = true; release(s); const blob = new Blob(chunks, { type: r.mimeType || "audio/mp4" }); chunks = []; done({ blob, ms: Date.now() - startedAt }); };
    r.onstop = () => setTimeout(end, 50); // a last piece of sound can arrive just after "stop"
    try { r.stop(); } catch { end(); }
    setTimeout(end, 3000); // a phone that never reports the stop
  });
}

const toB64 = (b: Blob) => new Promise<string>((ok, no) => { const f = new G.FileReader(); f.onload = () => ok(String(f.result).split(",")[1] || ""); f.onerror = no; f.readAsDataURL(b); });
/** The recording as 16 kHz mono WAV (a format the speech service always reads); the original if the phone cannot convert it. */
async function asWav(blob: Blob): Promise<{ data: string; mime: string }> {
  try {
    const AC = G.AudioContext || G.webkitAudioContext, OAC = G.OfflineAudioContext || G.webkitOfflineAudioContext;
    const bytes = await blob.arrayBuffer(); const ac = new AC();
    const buf: any = await new Promise((ok, no) => { const p = ac.decodeAudioData(bytes, ok, no); if (p?.then) p.then(ok, no); });
    try { ac.close?.(); } catch { /* closed */ }
    const rate = 16000, len = Math.max(1, Math.ceil(buf.duration * rate));
    const off = new OAC(1, len, rate); const src = off.createBufferSource(); src.buffer = buf; src.connect(off.destination); src.start(0);
    const out: any = await new Promise((ok) => { off.oncomplete = (e: any) => ok(e.renderedBuffer); const p = off.startRendering(); if (p?.then) p.then(ok); });
    const pcm: Float32Array = out.getChannelData(0), n = pcm.length;
    const v = new DataView(new ArrayBuffer(44 + n * 2)); const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) { const x = Math.max(-1, Math.min(1, pcm[i])); v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
    return { data: await toB64(new Blob([v.buffer], { type: "audio/wav" })), mime: "audio/wav" };
  } catch { return { data: await toB64(blob), mime: (blob.type || "audio/mp4").split(";")[0] }; }
}

/** Why a hold gave no text, as a key of the app's texts (i18n): the screen shows it. */
export const voiceErrKey = (e: any) => { const m = String(e?.message || e); return m === "mic-denied" ? "micDenied" : m === "mic-ready" ? "micReady" : m === "empty" ? "holdSpeak" : m === "no-sound" ? "voiceNoSound" : "voiceFailed"; };

/** One hold of the button: start() when pressed (resolves to an error code if the recording could not start, e.g.
 *  "mic-ready" when the phone first asked for the microphone), text() when let go (the words said), cancel() to drop it. */
export function holdRecorder() {
  let starting: Promise<string> | null = null, failed: any = null;
  return {
    start(): Promise<string> {
      failed = null;
      starting = startRecording().then(() => "", (e) => { failed = e; const m = e?.name === "NotAllowedError" || e?.name === "SecurityError" ? "mic-denied" : String(e?.message || e); return m === "superseded" ? "" : m; });
      return starting;
    },
    cancel() { starting = null; cancelRecording(); },
    async text(lang: string, hints: string[] = []): Promise<string> {
      const code = await starting; starting = null;
      if (failed) throw new Error(code || "superseded");
      const t0 = Date.now(); let r: { blob: Blob; ms: number } | null = null;
      const note = (why: string) => { // written down for the owner (admin inbox), so it can be fixed
        const nav = G.navigator || {};
        supabase.from("agent_inbox").insert({ source: "app", kind: "debug", area: "voice", status: "done", title: "Voice: " + why.slice(0, 120), body: why.slice(0, 400), data: { ua: nav.userAgent || "", standalone: nav.standalone ?? null, seconds: Math.round((Date.now() - t0) / 1000), clip_ms: r?.ms ?? null, bytes: r?.blob.size ?? null, ...info } }).then(() => {}, () => {});
      };
      r = await stopRecording();
      if (!r || r.ms < 400) throw new Error("empty"); // a tap, not a hold
      if (r.blob.size < 800) { note("no sound in the recording"); throw new Error("no-sound"); }
      try {
        const { data, mime } = await asWav(r.blob);
        // Normally back in 2-4 seconds; after 30 seconds he is told to say it again instead of waiting.
        const call = supabase.functions.invoke("hear", { body: { audio: data, mime, lang, hints: hints.slice(0, 100) } });
        const { data: res, error } = (await Promise.race([call, new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 30000))])) as any;
        if (error) { let msg = error.message; try { const j = await (error as any).context?.json?.(); if (j?.error) msg = j.error; } catch { /* no body */ } throw new Error(msg); }
        if ((res as any)?.error) throw new Error((res as any).error);
        const text = String((res as any)?.text || "").trim();
        if (!text) note("server heard nothing");
        return text;
      } catch (e: any) { note("could not be written: " + String(e?.message || e)); throw e; }
    },
  };
}

// Holding the button on an iPhone web app: the browser can end a press by itself (a small finger movement starts a
// scroll, the phone cancels the touch, the window loses focus). That is not "let go": the recording carries on and
// stops when the finger really comes up (anywhere on the screen) or when the button is tapped once more.
/** The press ended because the finger came up (not because the browser or the page cut it off). */
export const isRelease = (e: any) => { const t = String(e?.nativeEvent?.type ?? e?.type ?? ""); return !t || /(end|up)$/.test(t) || t === "click"; };
/** Calls fn once, the next time a finger (or mouse) comes up anywhere on the page. Returns a function that cancels it. */
export function onFingerUp(fn: () => void): () => void {
  const d: any = G.document; if (!d?.addEventListener) return () => {};
  const kinds = ["touchend", "pointerup", "mouseup"];
  const off = () => kinds.forEach((k) => d.removeEventListener(k, h, true));
  function h() { off(); fn(); }
  kinds.forEach((k) => d.addEventListener(k, h, true));
  return off;
}
const cutSeen = new Set<string>();
/** Writes down once per app start what cut a hold short, so it can be checked (admin inbox). */
export function noteCut(e: any, where: string) {
  const t = String(e?.nativeEvent?.type ?? e?.type ?? "unknown");
  if (cutSeen.has(where + t)) return; cutSeen.add(where + t);
  const nav = G.navigator || {};
  supabase.from("agent_inbox").insert({ source: "app", kind: "debug", area: "voice", status: "done", title: `Mic hold cut by "${t}" (${where}); recording carried on`, body: "", data: { ua: nav.userAgent || "", standalone: nav.standalone ?? null } }).then(() => {}, () => {});
}
