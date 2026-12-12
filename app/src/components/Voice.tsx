// Voice input: the phone's own speech recognition (Urdu by default), with typing as the fallback.
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from "expo-speech-recognition";
import React, { useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useData } from "../lib/data";
import { speechLang } from "../lib/i18n";
import { pointFix } from "../lib/measure";
import { canRecord, holdRecorder, isRelease, markRecognitionBroken, MIC_FATAL, noteCut, onFingerUp, recordInstead, voiceErrKey } from "../lib/recorder";
import { hush, isSpeaking, stopListening } from "../lib/talk";
import { Field, Icon, T, useColors } from "../ui";

export function Voice({ value, onChange, hints = [], placeholder, onDone }: { value: string; onChange: (v: string) => void; hints?: string[]; placeholder?: string; onDone?: () => void }) {
  const { t, lang, vlang } = useData(); const c = useColors();
  const [on, setOn] = useState(false), [err, setErr] = useState(""), [writing, setWriting] = useState(false);
  // iPhone web app from the Home Screen (no speech recognition there): the sound is recorded and written down by the server.
  const rec = useRef(holdRecorder()).current, recording = useRef(false), offUp = useRef<() => void>(() => {}), recAt = useRef(0);
  const [loose, setLoose] = useState(false); // the phone cut the hold short: recording goes on until the finger comes up or the button is tapped
  const boxId = useRef("vbox" + Math.random().toString(36).slice(2, 8)).current;
  const base = useRef(""), kept = useRef(""), starting = useRef(0), held = useRef(false), pressedAt = useRef(0), fire = useRef(false), heard = useRef(false);
  // When he lets go, what he said is acted on at once: no second button to press.
  const doneRef = useRef(onDone); doneRef.current = onDone;
  const finish = () => { if (!fire.current) return; fire.current = false; if (heard.current) setTimeout(() => doneRef.current?.(), 150); };

  useSpeechRecognitionEvent("result", (e: any) => {
    if (isSpeaking()) return; // the app's own voice is never written down
    let tr: string = e.results?.[0]?.transcript ?? "";
    // The phone listens in pieces: after a pause it starts a new piece from nothing. What was already said is kept,
    // so the box never starts again from the beginning while the person is still talking. (Some phones instead repeat
    // everything said so far in each piece: then the part already kept is not written twice.)
    if (kept.current && tr.trim().startsWith(kept.current.trim())) tr = tr.trim().slice(kept.current.trim().length).trim();
    if (tr) onChange(pointFix((base.current + tr).trim())); // "3 ishariya 20" is written 3.20
    if (tr) heard.current = true;
    if (e.isFinal && !held.current) finish();
    if (tr && e.isFinal) { base.current = (base.current + tr).trim() + " "; kept.current = (kept.current + " " + tr).trim(); }
    if (e.isFinal && typeof e.results?.[0]?.confidence === "number" && e.results[0].confidence > 0 && e.results[0].confidence < 0.35) setErr(t("voiceUnclear"));
  });
  useSpeechRecognitionEvent("end", () => {
    if (recording.current) return;
    if (held.current) { setTimeout(() => { if (held.current) go(); }, 150); return; } // the phone paused by itself: keep listening while he holds
    if (Date.now() - starting.current > 500) setOn(false);
    finish();
  });
  useSpeechRecognitionEvent("error", (e: any) => {
    if (recording.current) return;
    if (MIC_FATAL.includes(e?.error)) { // speech recognition cannot run on this phone: from now on the sound is recorded instead
      markRecognitionBroken(); setOn(false);
      if (!canRecord()) { held.current = false; setErr(t("voiceKeyboard")); try { (globalThis as any).document?.querySelector(`#${boxId} textarea`)?.focus(); } catch { /* not web */ } return; }
      if (held.current) startRec(); // still held: carry on by recording
      else setErr(t("voiceAgain"));
      return;
    }
    if (held.current && (e.error === "no-speech" || e.error === "aborted")) { setTimeout(() => { if (held.current) go(); }, 300); return; }
    if (e.error === "aborted") { if (Date.now() - starting.current > 500) setOn(false); return; }
    setOn(false); if (e.error !== "no-speech") setErr(t("voiceUnclear"));
  });

  // The page is closed (cancel, save, back): the microphone is let go, so the next page can use it.
  useEffect(() => () => { held.current = false; stopListening(); offUp.current(); rec.cancel(); }, []);

  const startRec = () => {
    base.current = value ? value + " " : ""; heard.current = false; recording.current = true; recAt.current = Date.now(); setLoose(false); setOn(true);
    offUp.current(); offUp.current = onFingerUp(() => stopRec()); // the finger comes up, wherever it is by then
    const at = recAt.current; setTimeout(() => { if (recording.current && recAt.current === at) stopRec(); }, 90000); // never longer than 1.5 minutes
    rec.start().then((code) => { // could not start (e.g. the phone first asked for the microphone): say why, nothing to write
      if (!code || !recording.current || recAt.current !== at) return;
      offUp.current(); offUp.current = () => {}; recording.current = false; held.current = false; setLoose(false); setOn(false); setErr(t(voiceErrKey(code)));
    });
  };
  const stopRec = () => {
    if (!recording.current) return;
    offUp.current(); offUp.current = () => {}; recording.current = false; held.current = false; setLoose(false); setOn(false);
    if (Date.now() - recAt.current < 350) { rec.cancel(); setErr(t("holdSpeak")); return; }
    setWriting(true);
    rec.text(vlang, hints).then((tr) => {
      if (!tr) { setErr(t("voiceUnclear")); return; }
      onChange(pointFix((base.current + tr).trim())); heard.current = true; fire.current = true; finish();
    }).catch((e) => setErr(t(voiceErrKey(e)))).finally(() => setWriting(false));
  };

  const go = () => { try { ExpoSpeechRecognitionModule.start({ lang: speechLang(vlang), interimResults: true, continuous: true, contextualStrings: hints.slice(0, 100) } as any); setOn(true); } catch { /* already listening */ } };
  // Hold to talk: listening starts when the button is pressed and stops the moment it is let go.
  const pressIn = async () => {
    if (recording.current) { stopRec(); return; } // a tap while it records (after the phone cut the hold short): done
    held.current = true; pressedAt.current = Date.now(); setErr(""); hush(); // the person wants to speak: the app stops talking at once
    if (writing) { held.current = false; return; } // the last one is still being written down
    if (recordInstead()) { startRec(); return; }
    recording.current = false;
    const p = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
    if (!p.granted) { held.current = false; setErr(t("micDenied")); return; }
    if (!held.current) return;
    base.current = value ? value + " " : ""; kept.current = "";
    stopListening(); await new Promise((r) => setTimeout(r, 150)); // anything still listening from a cancelled page is ended first
    if (!held.current) return;
    heard.current = false; starting.current = Date.now(); go();
  };
  const pressOut = (e?: any) => {
    const short = Date.now() - pressedAt.current < 350;
    if (recording.current) { if (isRelease(e)) stopRec(); else { setLoose(true); noteCut(e, "voice"); } return; }
    if (!held.current) return;
    held.current = false; setOn(false);
    if (short) { stopListening(); setErr(t("holdSpeak")); return; }
    fire.current = true;
    try { ExpoSpeechRecognitionModule.stop(); } catch { /* already stopped */ }
    setTimeout(finish, 1500); // if the phone never reports the end
  };

  return (
    <View style={{ gap: 10, alignItems: "stretch" }}>
      <Pressable accessibilityRole="button" accessibilityLabel={t("tapSpeak")} onPressIn={pressIn} onPressOut={pressOut} delayLongPress={100000} {...({ dataSet: { hold: "1" } } as any)}
        style={({ pressed }) => ({ ...({ touchAction: "none" } as any), alignSelf: "center", width: 132, height: 132, borderRadius: 66, borderWidth: 6, borderColor: on ? c.bad : c.accent, backgroundColor: on ? c.badSoft : c.surface, alignItems: "center", justifyContent: "center", opacity: pressed ? 0.8 : 1 })}>
        <Icon name={on ? "stop" : "mic"} size={54} color={on ? c.bad : c.accent} />
      </Pressable>
      <T center bold size={18}>{on ? t(loose ? "tapToStop" : "listening") : writing ? t("voiceWriting") : t("tapSpeak")}</T>
      {err ? <T center color={c.warn}>{err}</T> : null}
      <View nativeID={boxId}><Field label={t("orType")} value={value} onChange={onChange} multiline placeholder={placeholder} /></View>
    </View>
  );
}
