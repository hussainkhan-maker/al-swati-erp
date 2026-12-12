// Edge Function "site": turns what a supervisor says or types on site into clean lines.
//  kind "material": an order for accessories (angles, glue, bolts, anchors…)  → Arabic item lines for the supplier
//  kind "stone":    stone sizes to order ("30×60, 20 pieces, for the entrance")  → size lines
//  Every answer may carry "ask": one short question back to the speaker, in his language, when something is missing or unclear.
//  action "make_project": a staff member named a project the app does not have and agreed to add it.
//  kind "measure":  measured work of a subcontractor ("column 3.2 by 0.6, ceiling 4 by 2 minus 0.5") → length, width, deduction
// The app does every sum; this function only reads the words. Any signed-in, active account may use it.
// It keeps learning the team's own words: after a sheet is made final, action "learn" compares what was said with what was
// kept and saves new word pairs in preferences "site_terms"; every later reading gets that list.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const URL_ = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const KEY = Deno.env.get("ANTHROPIC_API_KEY")!;
const db = createClient(URL_, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const MODEL = Deno.env.get("AI_MODEL_SITE") ?? "claude-sonnet-5-5";
// Notes are read by the stronger model (the owner's choice, 1 Dec 2026: understand more, still answer in seconds, with
// thinking switched off); the small fast one only if it fails.
const SMART = Deno.env.get("AI_MODEL_SITE_SMART") ?? "claude-sonnet-5-5";
const BRAIN = [SMART, "claude-haiku-5-5"];
let NO_THINK = true; // short notes need no long thinking; if the model refuses the switch, it is left as it is
// When Claude cannot answer (its key refused, out of credit, down), Google Gemini reads the note instead, so the site never
// stops: from 9 to 12 Dec 2026 the Claude key was refused and every measurement came back "not understood".
const GEMINI_KEY = Deno.env.get("GEMINI_API_KEY") ?? "";
const GEMINI = [Deno.env.get("AI_MODEL_SITE_GEMINI") ?? "gemini-3-flash-preview", "gemini-3.5-flash-lite"];
let CLAUDE_OFF = 0; // the Claude key was refused: Claude is skipped for 10 minutes, then tried again
async function gemini(model: string, system: string, content: string, max: number, ms: number) {
  const send = (think: boolean) => fetch("https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent", {
    method: "POST", signal: AbortSignal.timeout(ms), headers: { "x-goog-api-key": GEMINI_KEY, "content-type": "application/json" },
    body: JSON.stringify({ system_instruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: content }] }],
      generationConfig: { maxOutputTokens: Math.max(max, 2048), responseMimeType: "application/json", ...(think ? { thinkingConfig: { thinkingLevel: "minimal" } } : {}) } }),
  }).catch((e) => new Response(String(e), { status: 599 }));
  let r = await send(true);
  if (r.status === 400) r = await send(false);
  if (!r.ok) throw new Error(`Gemini ${r.status}`);
  const j = await r.json();
  const text = (j.candidates?.[0]?.content?.parts ?? []).filter((x: any) => !x.thought).map((x: { text?: string }) => x.text ?? "").join("");
  const u = j.usageMetadata || {};
  return { text, usage: { input_tokens: u.promptTokenCount || 0, output_tokens: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0) } };
}
async function read(models: string[], system: string, content: string, max: number): Promise<{ text: string; model: string; usage: any }> {
  let last = "";
  if (Date.now() < CLAUDE_OFF) models = [];
  // Everything before "THE NOTE:" (the rules, the team's words, the names) is the same call after call, so it is kept warm
  // (prompt caching): the reader starts on the new words at once, and it costs less.
  const at = content.lastIndexOf("THE NOTE:");
  const parts = at > 0 ? [{ type: "text", text: content.slice(0, at), cache_control: { type: "ephemeral" } }, { type: "text", text: content.slice(at) }] : [{ type: "text", text: content }];
  for (const model of models) {
    const send = (quiet: boolean) => fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model, max_tokens: max, system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }], messages: [{ role: "user", content: parts }], ...(quiet ? { thinking: { type: "disabled" } } : {}) }) });
    let quiet = NO_THINK, r = await send(quiet);
    if (r.status === 400 && quiet) { NO_THINK = false; quiet = false; r = await send(false); }
    if (!r.ok) { last = `AI ${r.status}`; if (r.status === 401 || r.status === 403) { CLAUDE_OFF = Date.now() + 600000; console.error("site: Claude key refused, Gemini reads instead"); break; } continue; }
    const j = await r.json();
    const text = (j.content ?? []).filter((c: { type: string }) => c.type === "text").map((c: { text: string }) => c.text).join("");
    if (text.indexOf("{") >= 0 && text.lastIndexOf("}") > text.indexOf("{")) return { text, model: model + (quiet ? "" : " (thinking)"), usage: j.usage || {} };
    last = "No JSON";
  }
  if (GEMINI_KEY) for (const [i, model] of GEMINI.entries()) {
    try {
      const g = await gemini(model, system, content, max, i === 0 ? 20000 : 35000);
      if (g.text.indexOf("{") >= 0 && g.text.lastIndexOf("}") > g.text.indexOf("{")) return { text: g.text, model, usage: g.usage };
      last = "No JSON (" + model + ")";
    } catch (e) { last = String((e as Error).message || e); console.error("site:", model, last); }
  }
  throw new Error(last || "AI did not answer");
}
const cut = (t: string) => JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1));
const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info" };

const SYSTEM = `You read short site notes of a stone cladding contractor in Saudi Arabia. The speaker (a site supervisor, Abu the manager, or the owner) mixes Urdu, Pashto, Arabic and English, often in one sentence; speech recognition may spell words badly, and Pashto or Arabic words may come written in Urdu letters. Return ONLY JSON, no other text.
Rules: write exactly what was said. Never invent an item, a size or a number, never swap an item for a similar one, never tidy or round a size. Copy every number exactly as said, in digits 0-9. If something is unclear, keep the speaker's own words in "note" and leave the number null.
You are also the one who talks back to him. In every answer add "ask": ONE short, friendly question in the language named as REPLY LANGUAGE (ur = simple everyday Urdu in Urdu script, never Arabic or English, whatever languages he mixed; ar = Arabic; en = English), the way a helpful colleague on site would say it aloud, one thing only, so it is clear when read out, when something he needs is missing or could mean two things (a length without a width, a number that could be 16 or 60, an item without a quantity, a place without a name, no subcontractor named for a measurement). Ask about the most important gap only, and name the line. If everything is clear, "ask" is "". Never ask for something he already said. Ask ONLY for what the sheet cannot be made without: a missing length, width or quantity, which subcontractor, which project. Never ask about thickness, stone type, colour, finish, price, date or anything else he did not bring up, and never ask whether he wants a PDF.
Projects have nicknames: the team often calls a project by its area or by any name they like. If he names a place that is not in the project list, do not refuse and do not treat it as unknown when the answer is obvious: if the list has exactly one project, he means that one; if the name is clearly the area or another spelling of one listed project, he means that one. In both cases use that project and return the name he said in "alias", so it is remembered and never asked again.
Site words: zawiya / زاوية = angle (bracket); tool / طول = length; ard / عرض = width; khasam / خصم = deduction (opening to subtract); amood / عمود = column; saqaf / sagaf / سقف = ceiling; soffit / scoffit / سوفيت = soffit; honeycomb / هني كومب = honeycomb panel; pillar / piller = عمود; deewar / jidar / جدار = wall; seedhi deewar = straight wall; habba / حبة = piece; kartoon / كرتون = carton; bolt / مسمار / برغي; glue brands such as Abu Jamal (أبو جمال) or Om Jamal (أم جمال) are kept as brand names.`;

const TASK: Record<string, string> = {
  material: `This is an ORDER for accessories and materials. Write each item name in Arabic the way a Saudi building-materials shop writes it; keep brand names; if you do not know the Arabic trade word, keep the speaker's own word. Return {"party":"<supplier or shop if said, else empty>","lines":[{"name":"<item in Arabic>","size":"<size or type as said, e.g. 5×5 سم, M10×100>","qty":<number or null>,"unit":"<حبة, كرتون, كيس, متر… as said, else حبة>","note":"<anything else said about it>"}]}`,
  stone: `This is a list of STONE SIZES to order or that arrived. Sizes are in centimetres unless the speaker says metres (then convert to cm). A stone size is said WIDTH FIRST, then LENGTH: "30×60", "30 by 60", "30 60" or "tees saath" is w 30, l 60. The count of pieces is the number said with pathar / پتھر / حبة / piece / عدد / دانہ / نگ, before or after the size: "10 pathar 30×60 ke" = qty 10, w 30, l 60; "30×60 ke 10" = the same. Numbers may come as words in Urdu, Hindi or Arabic (تیس 30, چالیس 40, پچاس 50, ساٹھ 60, اسی 80, نوے 90, سو 100, ایک سو بیس 120, عشرين 20, ثلاثين 30, ستين 60): write them as digits. A point may be said as ishariya: "2 ishariya 5" is 2.5. Return {"party":"<supplier if said, else empty>","lines":[{"stone":"<which stone, in Arabic as the team says it: حجر ابيض (white stone), حجر اصفر (limestone, Riyadh stone, yellow stone), رخام (marble), جرانيت (granite), with the finish if said: ابو شرطه, مجلي, مسمفر, and the thickness if said (3 سم). If he names the stone once for the whole note it applies to every line until he names another; empty if never said>","place":"<where it goes, if said, in Arabic>","w":<width cm>,"l":<length cm>,"qty":<pieces>,"note":"<anything else said, in Arabic>"}]} Every size he says is its own line, in his order; never add two sizes together.`,
  measure: `This is the MEASURED WORK of a subcontractor. Lengths are in metres unless the speaker says cm (then convert to metres). A point is said as ishariya (اشاریہ, इशारिया): "3 ishariya 20" is 3.20. Everything written is in Arabic; only the digits are Western. Return {"party":"<subcontractor name if said, written exactly as in Known names (he may say it in Arabic or Urdu); a name that is not in Known names as he said it; else empty>","new_party":<true when he says this is a new subcontractor (naya, new, جديد, نیا) or names one that is not in Known names, else false>,"lines":[{"place":"<the area or place if said, in Arabic (entrance → المدخل, front → الواجهة)>","element":"<always in Arabic: عمود (column, pillar, piller, amood), سقف (ceiling, saqaf), سوفيت (soffit), هني كومب (honeycomb), جدار (wall, deewar, jidar), جدار مستقيم (straight wall), كمرة (beam, kamra), باب (door), شباك (window), درج (stairs), ديكور (decor); any other item in its Saudi Arabic trade word; empty if not said>","qty":<how many identical pieces he said, e.g. "5 amood 4 by 2" is qty 5; 1 if he gave no count>,"l":<length m>,"w":<width or height m>,"deduct":<deduction in m², 0 if none>,"system":"<channel if he says this work is on C-channel (channel, چینل, شانل, قناة, سي شانل); wall if he says it is fixed on the wall (deewar pe, على الجدار, direct); empty if he does not say. If he says it once for the whole note, it applies to every line>"}]} DEDUCTIONS (khasam / خصم, a door, a window, any opening): a deduction is ALWAYS its own line and never belongs to the size said before or after it. Write it as a line with "ded":true, "element":"<باب, شباك or what he called it, in Arabic; empty if he only said khasam>", and its size: "l" and "w" if he gave two sizes, or "m2":<square metres> with l and w 0 if he gave one number ("khasam 1.5"). "deduct" on every line is always 0. Example: "deewar 6 by 3 khasam door 2 by 1" is two lines: the wall 6 by 3, and {"ded":true,"element":"باب","l":2,"w":1}. "system" is filled only when he says it; on a site with one kind of fixing he says nothing and it stays empty. One line per measured place. Every size he says is its own line, in the order he said it: never join two entries into one line and never add them together, even when the sizes are the same or the element is the same. Only when he himself gives a count for one size ("5 amood 4 by 2", "teen deewar 6 by 3") is it one line with that qty. Do not multiply anything. ONE SIZE ONLY: the team often measures one side first (often the width or height of a wall) and says the other later, when it is measured. When he gives only one size for a place ("deewar ard 3", "jidar ka arz 3"), still write that line: the size in its own field (ard, arz, ardh, عرض, height, oonchai, اونچائی → "w"; tool, طول, length, lambai, لمبائی → "l") and 0 in the other; never invent the missing one. When he then gives only the missing size ("tool 5", "baqi tool 5", "ab tool 5", or one number alone), write ONE line with only that size and no element unless he names one: the app puts it on the place that is waiting for it.`,
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const json = (b: unknown, st = 200) => new Response(JSON.stringify(b), { status: st, headers: { ...cors, "content-type": "application/json" } });
  try {
    const u = createClient(URL_, ANON, { global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: who } = await u.auth.getUser();
    if (!who?.user) return json({ error: "Sign in first" }, 401);
    const { data: prof } = await db.from("profiles").select("role, active").eq("id", who.user.id).single();
    if (!prof?.active || !["admin", "abu", "supervisor"].includes(prof.role)) return json({ error: "Not allowed" }, 403);
    const p = await req.json().catch(() => ({}));
    const kind = String(p.kind || ""), text = String(p.text || "").slice(0, 3000).trim();
    const replyLang = ["ur", "ar", "en"].includes(p.lang) ? p.lang : "ur";
    const { data: tp } = await db.from("preferences").select("value").eq("key", "site_terms").maybeSingle();
    const terms: { said: string; means: string }[] = ((tp?.value as any)?.terms || []).filter((t: any) => t?.said && t?.means);
    // After "Final": what did the speaker say, and what did the team keep? New word pairs are remembered.
    if (p.action === "learn") {
      const heard = String(p.heard || "").slice(0, 3000), kept = JSON.stringify(p.lines || []).slice(0, 4000);
      if (!heard.trim() || kept.length < 5) return json({ ok: true, learned: 0 });
      let lt = "";
      try { lt = (await read(["claude-haiku-5-5"], SYSTEM, `A supervisor said the NOTE; the FINAL LINES are what the team kept after correcting. List the site words, item names, brand names or ways of saying a size that this team uses and that a reader should remember next time: "said" = the word as spoken or as speech recognition wrote it, "means" = how the team writes it. Only pairs clearly supported by both texts, at most 6, none already in KNOWN. Return {"terms":[{"said":"","means":""}]}\nKNOWN: ${JSON.stringify(terms.slice(-80))}\nNOTE: ${heard}\nFINAL LINES: ${kept}`, 700)).text; } catch { return json({ ok: false }); }
      const la = lt.indexOf("{"), lb = lt.lastIndexOf("}");
      const fresh = la >= 0 && lb > la ? (JSON.parse(lt.slice(la, lb + 1)).terms || []) : [];
      const have = new Set(terms.map((t) => t.said.toLowerCase()));
      const add = fresh.filter((t: any) => t?.said && t?.means && !have.has(String(t.said).toLowerCase())).slice(0, 6).map((t: any) => ({ said: String(t.said).slice(0, 60), means: String(t.means).slice(0, 80) }));
      if (add.length) await db.from("preferences").upsert({ key: "site_terms", value: { terms: [...terms, ...add].slice(-200) }, updated_at: new Date().toISOString() });
      return json({ ok: true, learned: add.length });
    }
    // Voice first: the speaker only talks; this works out which of the four sheets he means and fills it.
    if (p.action === "route") {
      if (!text) return json({ error: "Nothing to read" }, 400);
      const got = await read(BRAIN, SYSTEM, `First decide what the speaker wants, then fill it. Return {"kind":"material|stone|measure|pay","project":"<project name if he said one, exactly as in PROJECTS, else empty>","party":"<supplier or subcontractor>","amount":<SAR paid, only for pay, else null>,"rate":<supplier's rate per m2 if said, only for stone, else null>,"method":"<Cash|Hawala|Bank transfer, only for pay>","lines":[...],"ask":"<as the system rules say, else empty>","alias":"<the nickname he used for the chosen project when it is not that project's listed name, else empty>","new_project":"<only if he clearly names a project, site or area that is NOT in PROJECTS and is not one of the team's words for a listed project: that name as he said it, in Latin letters if he spoke Urdu or English, Arabic if he spoke Arabic. Else empty. Never a subcontractor, a supplier, a place inside a building or a stone type>"}
REPLY LANGUAGE: ${replyLang}
kind "material" = he orders accessories or materials. ${TASK.material}
kind "stone" = he lists stone sizes ordered or arrived. ${TASK.stone}
kind "measure" = he gives measured work of a subcontractor. ${TASK.measure}
kind "pay" = he says money was paid to a stone supplier (cash, hawala): lines is [].
${terms.length ? "This team's own words (said → written): " + JSON.stringify(terms.slice(-120)) + "\n" : ""}PROJECTS: ${JSON.stringify((p.projects || []).slice(0, 40))}
PROJECT NICKNAMES already learned (listed name → what the team calls it): ${JSON.stringify(p.aka || {}).slice(0, 1500)}
Known names: ${JSON.stringify(p.names || []).slice(0, 1500)}
THE NOTE: ${text}`, 1800);
      const o = cut(got.text);
      await db.from("ai_usage").insert({ user_id: who.user.id, task: "site_route", model: got.model, input_tokens: got.usage.input_tokens || 0, output_tokens: got.usage.output_tokens || 0 }).then(() => {}, () => {});
      if (!["material", "stone", "measure", "pay"].includes(o.kind)) return json({ error: "Could not tell what you need. Say: order, stone, measurement or payment." }, 422);
      return json({ kind: o.kind, project: String(o.project || ""), party: String(o.party || "").slice(0, 120), amount: o.amount ?? null, rate: o.rate ?? null, method: String(o.method || ""), lines: Array.isArray(o.lines) ? o.lines.slice(0, 80) : [], ask: String(o.ask || "").slice(0, 300), alias: String(o.alias || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40), new_project: String(o.new_project || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 60) });
    }
    // The app learns a project's nickname by itself: the name the person used is kept with the project, so it is understood
    // next time without anyone being asked. Only for a project that person may see.
    if (p.action === "alias") {
      const alias = String(p.alias || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40), pid = String(p.project_id || "");
      if (alias.length < 2 || !pid) return json({ ok: false });
      const { data: pr } = await db.from("projects").select("id, name, owner, site").eq("id", pid).maybeSingle();
      if (!pr) return json({ ok: false });
      const mine = prof.role === "admin" || (prof.role === "abu" && pr.owner === "abu") || (prof.role === "supervisor" && !!(await db.from("project_members").select("project_id").eq("project_id", pid).eq("user_id", who.user.id).maybeSingle()).data);
      if (!mine) return json({ ok: false }, 403);
      const aka: string[] = Array.isArray((pr.site as any)?.aka) ? (pr.site as any).aka : [];
      if (alias.toLowerCase() === String(pr.name).toLowerCase() || aka.some((a) => String(a).toLowerCase() === alias.toLowerCase())) return json({ ok: true, known: true });
      await db.from("projects").update({ site: { ...((pr.site as any) || {}), aka: [...aka, alias].slice(-12) } }).eq("id", pid);
      return json({ ok: true, learned: alias, project: pr.name });
    }
    // The everyday voice box ("Zar did 40 metres", "bought glue for 300"): one note becomes one action. Same answer shape as
    // the older reader, but read by the fast model and with the team's own words and project nicknames.
    if (p.action === "parse") {
      if (!text) return json({ error: "Nothing to read" }, 400);
      const langName = replyLang === "ar" ? "Arabic" : replyLang === "en" ? "English" : "Urdu";
      const allowed = prof.role === "supervisor" ? "purchase|expense|progress|statement|unknown" : "purchase|expense|income|loan|subpay|rate|mrn|progress|statement|unknown";
      const got = await read(BRAIN, `You turn one spoken or typed note from a stone, marble and granite cladding contractor in Saudi Arabia into ONE JSON action. The note may mix Urdu, Pashto, Arabic and English in one sentence and comes from speech recognition, so spelling can be rough. Return ONLY JSON.`, `Context (JSON): ${JSON.stringify(p.context ?? {}).slice(0, 6000)}
${terms.length ? "This team's own words (said → meaning): " + JSON.stringify(terms.slice(-120)) + "\n" : ""}Note: """${text.slice(0, 2000)}"""
Return JSON only:
{"intent":"${allowed}",
 "project_id":"<id from context or null>",
 "alias":"<the nickname he used for that project when it is not the project's listed name, else empty>",
 "split":[{"project_id":"<id>","pct":<number>}],
 "amount":<number|null>, "loan":<number|null>,
 "vat_amount":<number|null>, "vat_company":"<company|null>",
 "supplier":"<or null>", "sub_name":"<or null>",
 "description":"<short, in ${langName}>",
 "lines":[{"name":"<material>","qty":<n>,"unit":"<bag|sqm|rft|ton|pcs|...>","price":<n|null>}],
 "progress":[{"sub_name":"<name>","qty":<n>,"unit":"sqm|rft|pcs","work":"<cladding|facade|wall|coping|...>"}],
 "statement":{"kind":"project|sub|supplier|material|vat","target":"<name>"},
 "heard":"<one short, clear sentence in simple ${langName} (Urdu script when Urdu) restating what you understood, numbers as digits; it is read aloud>",
 "questions":["<short question in ${langName}, only for something the entry cannot be saved without>"]}
Meaning of intents: income = money received from a client for a project (the total incl. VAT); loan = money borrowed from the company for a project; subpay = payment to a subcontractor; rate = a supplier price to remember; mrn = materials to request (material requisition); progress = meters done by subcontractors; statement = asking for an account or report.
Rules: digits 0-9 only. Never invent a number that was not said: use null and ask. For cladding work "meter / میٹر / متر" means square metres (unit "sqm") unless he clearly says running metres (tooli, rft, running, طولي). Leave out of the JSON any field that would be null or empty, except intent, heard and questions. Use split only when one purchase is shared between projects; percentages must add to 100.
Projects: the team calls a project by its area or any nickname. If the context has exactly one project, every note is about it. If he names a place that is clearly the area or another spelling of one listed project, it is that project. In both cases set project_id and put the name he said in "alias". Ask which project only when there are several and nothing points to one.`, 1200);
      await db.from("ai_usage").insert({ user_id: who.user.id, task: "site_parse", model: got.model, input_tokens: got.usage.input_tokens || 0, output_tokens: got.usage.output_tokens || 0 }).then(() => {}, () => {});
      return json(cut(got.text));
    }
    // The page assistant ("ask"): answers a question from the data the phone holds for that person (only what the role may
    // see), with the stronger model, in the talking language, short: the answer first.
    if (p.action === "ask") {
      const q = String(p.question || "").slice(0, 1500).trim();
      if (!q) return json({ error: "Nothing to read" }, 400);
      const langName = replyLang === "ar" ? "Arabic" : replyLang === "en" ? "English" : "simple everyday Urdu in Urdu script";
      const got = await read(BRAIN, `You are the personal assistant of the ${prof.role === "abu" ? "manager (Abu)" : prof.role} inside the ERP of AL-Swati Contracting, a stone cladding contractor in Saudi Arabia. The person may mix Urdu, Pashto, Arabic and English; understand what he means as a colleague would. Answer using ONLY the DATA. Numbers in digits, money in SAR. If the data does not hold the answer, say what is missing. Reply in ${langName}, whatever languages he mixed. Short and plain: the answer first, one thing at a time, at most 5 short lines; it is read aloud. Return ONLY JSON: {"text":"<the answer>"}`, `DATA: ${JSON.stringify(p.data ?? {}).slice(0, 120000)}\nQUESTION: ${q}`, 900);
      await db.from("ai_usage").insert({ user_id: who.user.id, task: "site_ask", model: got.model, input_tokens: got.usage.input_tokens || 0, output_tokens: got.usage.output_tokens || 0 }).then(() => {}, () => {});
      return json({ text: String(cut(got.text).text || "").slice(0, 3000) });
    }
    // A staff member named a project the app does not have, and said yes to adding it. It is made on Abu's side (the owner's
    // own projects stay his), the person who asked is put on it, and the owner is told in his approvals list. At most 3 a day each.
    // A staff member's project stays "pending" until the owner's Approve.
    if (p.action === "make_project") {
      const name = String(p.name || "").replace(/[\u0000-\u001f<>*]/g, "").trim().slice(0, 60); // "*" is a wildcard in the database search
      if (name.length < 2) return json({ error: "No project name" }, 400);
      // Same name (any case): "%" and "_" are plain letters here, never wildcards. An existing project is handed back only
      // when this person may use it; otherwise the name is taken, and nothing about that project is said.
      const { data: same } = await db.from("projects").select("id, name, owner").ilike("name", name.replace(/[\\%_]/g, (m) => "\\" + m)).limit(1);
      if (same?.[0]) {
        const mine = prof.role === "admin" || (prof.role === "abu" && same[0].owner === "abu")
          || (prof.role === "supervisor" && !!(await db.from("project_members").select("project_id").eq("project_id", same[0].id).eq("user_id", who.user.id).maybeSingle()).data);
        if (!mine) return json({ error: "Is naam ka project pehle se hai. Owner se poochein." }, 409);
        return json({ id: same[0].id, name: same[0].name, existed: true });
      }
      const since = new Date(Date.now() - 864e5).toISOString();
      const { count } = await db.from("projects").select("id", { count: "exact", head: true }).eq("created_by", who.user.id).gte("created_at", since);
      if (prof.role !== "admin" && (count ?? 0) >= 3) return json({ error: "3 new projects today already. Ask the owner." }, 429);
      const { data: made, error: me } = await db.from("projects").insert({ name, owner: prof.role === "admin" ? "admin" : "abu", status: prof.role === "admin" ? "active" : "pending", created_by: who.user.id }).select("id, name").single();
      if (me || !made) return json({ error: me?.message || "Could not add the project" }, 500);
      if (prof.role === "supervisor") await db.from("project_members").insert({ project_id: made.id, user_id: who.user.id }).then(() => {}, () => {});
      const { data: me2 } = await db.from("profiles").select("name").eq("id", who.user.id).single();
      await db.from("agent_inbox").insert({ source: "staff", kind: "approval", area: "site", status: "waiting", title: `Naya project: ${name} (${me2?.name || prof.role} ne bol kar banaya)`, body: `${me2?.name || prof.role} ne is project ka naam liya jo app me nahi tha, aur us ki haan pe ye Abu ke hisse me ban gaya.\nYeh aap ki haan tak "pending" rahega.\nApprove = project chalu; phir Projects me khol kar service fee, client aur company bhar dein.\nReject = project band ho jayega.`, data: { type: "new_project", project_id: made.id, from: me2?.name || "", role: prof.role, benefit: "Naya project: details bharni hain" } }).then(() => {}, () => {});
      return json({ id: made.id, name: made.name });
    }
    // A correction said on a sheet that already has lines ("the 5 columns make them 4", "line 3 delete", "door khasam 2 by 1
    // nahi 2 by 0.9"). Only the changes come back as steps; the app applies them, so a row he did not mean is never touched.
    if (p.action === "edit") {
      if (!TASK[kind] || !text) return json({ error: "Nothing to read" }, 400);
      const rows = (Array.isArray(p.lines) ? p.lines : []).slice(0, 150).map((l: any, i: number) => ({ row: i + 1, ...l }));
      const got = await read(BRAIN, SYSTEM, `${TASK[kind]}
THE SHEET ALREADY HAS THESE ROWS, numbered as the speaker sees them on his screen: ${JSON.stringify(rows).slice(0, 12000)}
The note may correct rows, delete rows, add new rows, or all of these. Return {"ops":[...],"party":"<the name if he names a subcontractor or supplier, else empty>","ask":"<as the system rules say>"}.
Steps in "ops", in the order he said them:
 {"op":"set","row":<n>,"set":{<only the fields that change, with the same field names and units as the rows>}}
 {"op":"plus","row":<n>,"field":"<qty, l, w or m2>","by":<number to add; negative to take away>}
 {"op":"del","row":<n>}
 {"op":"add","line":{<a new row in the format above>}}
Which row he means: by its number when he says one ("line 3", "row 3", "number 3", "teesri", "تیسری لائن", "نمبر 3", "सतर 3"); "last / aakhri / پچھلی / آخری" is the last row; otherwise by what he describes ("the 5 columns" = the row with عمود and qty 5; "the door khasam" = the deduction row with باب; "the ceiling" = the row with سقف; "30×60 wale pathar" = the stone row 30×60). If more than one row fits and he did not say which, return no step for it and ask which row number. "X kar do / X karo / X likho" sets that value ("5 amood ko 4 kar do" = set qty 4; "tool 3.5 kar do" = set l 3.5; "is ko khasam bana do" = set ded true). "X aur barha do / X ziyada" = plus +X; "X kam kar do / X ghata do" = plus -X. "nahi, 3 by 2 tha / 3 by 2 likho" after naming a row replaces that row's size. Delete only what he asks to delete. Never change a row he did not mean. Everything he newly measures or newly orders is an add step, written by the rules above.
REPLY LANGUAGE: ${replyLang}
${terms.length ? "This team's own words (said → written): " + JSON.stringify(terms.slice(-120)) + "\n" : ""}${p.names?.length ? "Known names (subcontractors, suppliers): " + JSON.stringify(p.names).slice(0, 1500) + "\n" : ""}THE NOTE: ${text}`, 2000);
      await db.from("ai_usage").insert({ user_id: who.user.id, task: "site_edit_" + kind, model: got.model, input_tokens: got.usage.input_tokens || 0, output_tokens: got.usage.output_tokens || 0 }).then(() => {}, () => {});
      const o = cut(got.text);
      return json({ ops: Array.isArray(o.ops) ? o.ops.slice(0, 100) : [], party: String(o.party || "").slice(0, 120), ask: String(o.ask || "").slice(0, 300) });
    }
    if (!TASK[kind] || !text) return json({ error: "Nothing to read" }, 400);
    const content = `${TASK[kind]} Add "ask" as the system rules say.\nREPLY LANGUAGE: ${replyLang}\n${terms.length ? "This team's own words, learned from earlier sheets (said → written): " + JSON.stringify(terms.slice(-120)) + "\n" : ""}${p.names?.length ? "Known names (subcontractors, suppliers): " + JSON.stringify(p.names).slice(0, 1500) + "\n" : ""}THE NOTE: ${text}`;
    const got = await read(BRAIN, SYSTEM, content, 1800);
    await db.from("ai_usage").insert({ user_id: who.user.id, task: "site_" + kind, model: got.model, input_tokens: got.usage.input_tokens || 0, output_tokens: got.usage.output_tokens || 0 }).then(() => {}, () => {});
    const parsed = cut(got.text);
    return json({ party: String(parsed.party || "").slice(0, 120), new_party: parsed.new_party === true, lines: Array.isArray(parsed.lines) ? parsed.lines.slice(0, 80) : [], ask: String(parsed.ask || "").slice(0, 300) });
  } catch (e) {
    return json({ error: String((e as Error).message || e) }, 500);
  }
});
