// One place for the app's voice, so it never talks over the person and never hears itself:
//  • say(): the microphone is closed first, then the app speaks. While it speaks, nothing it says is written down.
//  • hush(): the app stops speaking at once (the person tapped the microphone or closed the page).
// The clearest voice the phone has for that language is chosen (Urdu: an Urdu voice, never an English one reading Urdu
// letters), a little slower than normal, so it is easy to follow on a noisy site.
import * as Speech from "expo-speech";
import { ExpoSpeechRecognitionModule } from "expo-speech-recognition";
import { Linking, Platform } from "react-native";

let speaking = false;
export const isSpeaking = () => speaking;
export function stopListening() { try { ExpoSpeechRecognitionModule.abort(); } catch { /* not listening */ } }
export function hush() { speaking = false; try { Speech.stop(); } catch { /* no voice on this device */ } }

let voices: Speech.Voice[] | null = null;
const load = async () => { if (voices) return voices; try { voices = await Speech.getAvailableVoicesAsync(); } catch { voices = []; } return voices; };
load();
/** The best voice for "ur-PK" / "ar-SA" / "en-US": the same country first, then the same language; a clearer
 *  (enhanced or online) voice before a basic one. "" when the phone has none for that language. */
export async function voiceFor(language: string) {
  const vs = await load(), want = String(language || "").toLowerCase(), base = want.split("-")[0];
  const norm = (v: Speech.Voice) => String(v.language || "").toLowerCase().replace("_", "-");
  const score = (v: Speech.Voice) => (norm(v) === want ? 4 : 0) + (String(v.quality) === "Enhanced" ? 2 : 0) + (/network/i.test(v.identifier) ? 1 : 0);
  const fit = vs.filter((v) => norm(v).split("-")[0] === base).sort((a, b) => score(b) - score(a));
  return fit[0]?.identifier || "";
}
/** The phone has no voice for this language (e.g. no Urdu voice installed): the app then says so once. */
export const lacksVoice = async (language: string) => Platform.OS === "android" && (await load()).length > 0 && !(await voiceFor(language));
/** Opens the phone's text-to-speech settings, where the Urdu voice can be downloaded (Google → Install voice data). */
export const openVoiceSettings = () => { try { (Linking as any).sendIntent?.("com.android.settings.TTS_SETTINGS"); } catch { /* not on this phone */ } };

export function say(text: string, opts: Record<string, any> = {}, after?: () => void) {
  if (!text) { after?.(); return; }
  stopListening();
  try { Speech.stop(); } catch { /* no voice on this device */ }
  speaking = true;
  let ended = false;
  const done = () => { if (ended) return; ended = true; speaking = false; after?.(); };
  const lang = String(opts.language || "");
  const go = (voice: string) => { try { Speech.speak(text, { rate: /^ur|^ar/i.test(lang) ? 0.9 : 0.95, pitch: 1, ...opts, ...(voice && !opts.voice ? { voice } : {}), onDone: done, onStopped: done, onError: done }); } catch { done(); } };
  if (lang && Platform.OS !== "web") voiceFor(lang).then(go, () => go("")); else go("");
  // If the device never reports the end, do not stay deaf for ever.
  setTimeout(done, Math.min(60000, 4000 + text.length * 130));
}
