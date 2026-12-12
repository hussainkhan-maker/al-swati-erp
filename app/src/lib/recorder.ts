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
let rec: any = null, stream: any = null, chunks: Blob[] = [], startedAt = 0, gen = 0; // gen: a newer press or a cancel makes an older start void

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

export async function startRecording() {
  cancelRecording(); const my = gen;
  const s = await G.navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  if (my !== gen) { release(s); throw new Error("superseded"); } // he let go (or pressed again) while the phone was asking
  const MR = G.MediaRecorder;
  const type = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"].find((t) => { try { return MR.isTypeSupported?.(t); } catch { return false; } });
  const r = new MR(s, type ? { mimeType: type } : undefined);
  chunks = []; r.ondataavailable = (e: any) => { if (e.data?.size) chunks.push(e.data); };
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
  return new Promise((done) => {
    const end = () => { release(s); const blob = new Blob(chunks, { type: r.mimeType || "audio/mp4" }); chunks = []; done({ blob, ms: Date.now() - startedAt }); };
    r.onstop = end;
    try { r.stop(); } catch { end(); }
    setTimeout(() => { if (s?.active) end(); }, 3000); // a phone that never reports the stop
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

/** One hold of the button: start() when pressed, text() when let go (the words said, "" if nothing), cancel() to drop it. */
export function holdRecorder() {
  let starting: Promise<void> | null = null, failed: any = null;
  return {
    start() { failed = null; starting = startRecording().catch((e) => { failed = e; }); return starting; },
    cancel() { starting = null; cancelRecording(); },
    async text(lang: string, hints: string[] = []): Promise<string> {
      await starting; starting = null;
      if (failed) throw new Error(failed?.name === "NotAllowedError" || failed?.name === "SecurityError" ? "mic-denied" : String(failed?.message || failed));
      const r = await stopRecording();
      if (!r || r.blob.size < 800 || r.ms < 400) return "";
      const { data, mime } = await asWav(r.blob);
      const t0 = Date.now();
      try {
        // Normally back in 2-4 seconds; after 30 seconds he is told to say it again instead of waiting.
        const call = supabase.functions.invoke("hear", { body: { audio: data, mime, lang, hints: hints.slice(0, 100) } });
        const { data: res, error } = (await Promise.race([call, new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 30000))])) as any;
        if (error) { let msg = error.message; try { const j = await (error as any).context?.json?.(); if (j?.error) msg = j.error; } catch { /* no body */ } throw new Error(msg); }
        if ((res as any)?.error) throw new Error((res as any).error);
        return String((res as any)?.text || "").trim();
      } catch (e: any) {
        const nav = G.navigator || {}; // written down for the owner (admin inbox), so it can be fixed
        supabase.from("agent_inbox").insert({ source: "app", kind: "debug", area: "voice", status: "done", title: "Voice recording could not be written", body: String(e?.message || e).slice(0, 400), data: { ua: nav.userAgent || "", standalone: nav.standalone ?? null, seconds: Math.round((Date.now() - t0) / 1000), clip_ms: r.ms, bytes: r.blob.size } }).then(() => {}, () => {});
        throw e;
      }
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
