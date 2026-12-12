// Edge Function "hear": a short voice recording → the words said, written down (Google Gemini).
// Used where the phone's own speech recognition cannot run: an iPhone web app opened from the Home Screen
// (Apple allows speech recognition only inside Safari there), or any phone where it fails.
// The app records while the button is held and sends the sound here when it is let go.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const GEMINI_KEY = Deno.env.get("GEMINI_API_KEY") ?? "";
const FAST = Deno.env.get("AI_MODEL_FAST") ?? "";
// Gemini models that hear audio, fastest first. Measured 12 Dec 2026 (free key, a 3-second clip): gemini-3-flash-preview
// 1.4-2.2 s; the flash-lite models 36-40 s for the same clip (text is fast on them, audio is not), which timed out on the phone.
// The next model is tried if Google retires, limits or slows the first.
const MODELS = [...new Set([Deno.env.get("AI_MODEL_HEAR") ?? "", "gemini-3-flash-preview", "gemini-3.5-flash-lite"].filter(Boolean))];
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info" };
const LANG: Record<string, string> = { ar: "Arabic (Saudi)", ur: "Urdu", en: "English" };
const AUDIO = /^audio\/(wav|x-wav|mp4|m4a|x-m4a|aac|mpeg|mp3|ogg|webm|flac)$/;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "content-type": "application/json" } });
  try {
    const user = createClient(URL_, ANON, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: u } = await user.auth.getUser();
    if (!u?.user) return json({ error: "Sign in first" }, 401);
    const admin = createClient(URL_, SERVICE);
    const { data: prof } = await admin.from("profiles").select("role, active, must_change").eq("id", u.user.id).single();
    if (!prof?.active || prof.must_change) return json({ error: "Account not active" }, 403);
    if (prof.role !== "admin") { // a lost phone cannot run up the bill
      const { count } = await admin.from("ai_usage").select("id", { count: "exact", head: true }).eq("user_id", u.user.id).eq("task", "hear").gte("at", new Date(Date.now() - 864e5).toISOString());
      if ((count ?? 0) >= 400) return json({ error: "Today's voice limit is reached. Please type." }, 429);
    }
    if (!GEMINI_KEY) return json({ error: "Voice writing is not set up (GEMINI_API_KEY)." }, 503);

    const p = await req.json().catch(() => ({}));
    const audio = String(p.audio || ""), mime = String(p.mime || "audio/wav").split(";")[0].trim().toLowerCase();
    if (!audio || audio.length < 200) return json({ text: "" }); // nothing recorded
    if (audio.length > 14_000_000) return json({ error: "Too long. Hold the button for one entry at a time." }, 413);
    if (!AUDIO.test(mime)) return json({ error: "Unknown sound format " + mime }, 400);
    const lang = LANG[String(p.lang || "ur")] ?? "Urdu";
    const hints = (Array.isArray(p.hints) ? p.hints : []).map((h: unknown) => String(h).slice(0, 60)).filter(Boolean).slice(0, 100);
    const out = await write(audio, mime, lang, hints, admin, u.user.id);
    return json(out, out.error ? 502 : 200);
  } catch (e) {
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});

async function write(audio: string, mime: string, lang: string, hints: string[], admin: any, uid: string | null): Promise<{ text?: string; model?: string; error?: string }> {
  const prompt = `Write down exactly what is said in this recording. It is a worker or the owner of a stone and marble cladding contractor in Saudi Arabia talking to the company app, usually in ${lang}, often mixed with Arabic and English site words.
- Write each language in its own script: Urdu in Urdu script, Arabic in Arabic script, English in English.
- Numbers as digits 0-9. A decimal point said as a word (اعشاریہ، ishariya، فاصلة، point) becomes "." (3 اعشاریہ 20 → 3.20). Keep words such as ضرب، طول، عرض، خصم as they are said.
- Do not translate, summarise, correct or add anything. No speaker names, no notes.
- If nothing is said, or only noise, the text is empty.${hints.length ? `\nNames and words that may be said (spell them like this): ${hints.join(", ")}` : ""}
Return JSON only: {"text":"<what was said>"}`;
  let last = "";
  for (const [i, model] of MODELS.entries()) {
    const call = (think: boolean) => fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent", {
      method: "POST", signal: AbortSignal.timeout(i === 0 ? 15000 : 40000), // the phone waits: a slow model is left for the next one
      headers: { "x-goog-api-key": GEMINI_KEY, "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ inline_data: { mime_type: mime === "audio/x-wav" ? "audio/wav" : mime, data: audio } }, { text: prompt }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 2048, responseMimeType: "application/json", ...(think ? { thinkingConfig: { thinkingLevel: "minimal" } } : {}) },
      }),
    }).catch((e) => new Response(String(e), { status: 599 }));
    let r = await call(true);
    if (r.status === 400) r = await call(false); // a model that does not take the thinking setting
    if (!r.ok) { const e = `${model} ${r.status}: ${(await r.text()).slice(0, 160)}`; last += (last ? " | " : "") + e; console.error("hear:", e); continue; }
    const j = await r.json();
    try { const m = j.usageMetadata || {}; await admin.from("ai_usage").insert({ user_id: uid, task: "hear", model, input_tokens: m.promptTokenCount || 0, output_tokens: (m.candidatesTokenCount || 0) + (m.thoughtsTokenCount || 0), cache_read: 0, cache_write: 0 }); } catch { /* the log never blocks the answer */ }
    const raw = (j.candidates?.[0]?.content?.parts ?? []).map((x: { text?: string }) => x.text ?? "").join("").trim();
    let text = "";
    try { text = String(JSON.parse(raw.replace(/^```(?:json)?|```$/g, "").trim()).text ?? ""); } catch { text = raw; }
    return { text: text.replace(/\s+/g, " ").trim(), model };
  }
  return { error: "Voice could not be written: " + last };
}
