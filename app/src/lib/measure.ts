// One place for a measurement line's arithmetic and for the subcontractor's measurement paper, so the live sheet, the
// saved sheet and the PDF can never disagree. A line is one place he measured: count × length × width − deduction.
import { money, num, r2 } from "./fmt";

const n0 = (v: any) => { const x = num(v); return Number.isFinite(x) ? x : 0; };
/** How many identical pieces the line stands for ("5 columns 4 by 2"). One when he gave no count. */
export const mQty = (l: any) => { const q = n0(l?.qty); return q > 0 ? q : 1; };
/** A deduction entry: a door, a window or any opening he calls "khasam". It is its own entry, never part of another line,
 *  and it is taken off the total. He gives it as length × width, or as square metres straight away (m2). */
export const mIsDed = (l: any) => !!l?.ded;
const sized = (l: any) => n0(l?.l) > 0 && n0(l?.w) > 0;
/** Length × width; or, when he gave the area itself ("12 square metres"), that area. */
const size = (l: any) => r2(sized(l) ? mQty(l) * n0(l.l) * n0(l.w) : mQty(l) * n0(l?.m2));
export const mSized = sized;
export const mGross = size;
/** What the line adds to the total: work adds, a deduction takes away. */
export const mArea = (l: any) => (mIsDed(l) ? -size(l) : r2(Math.max(0, size(l) - n0(l?.deduct))));
export const mValid = (l: any) => sized(l) || n0(l?.m2) > 0;
/** A place measured on one side only so far (often the width of a wall first): it waits on the sheet for its other size,
 *  which is said later and filled in. It adds nothing to the total until then, and the sheet cannot be made final with it. */
export const mOpen = (l: any) => !mIsDed(l) && !(n0(l?.m2) > 0) && (n0(l?.l) > 0) !== (n0(l?.w) > 0);

/** Every name the team uses for a measured item (Arabic, Urdu, Hindi script, Roman, English) and the one Arabic word
 *  it is always written as, for the owner, Abu and the supervisors alike. Order matters: the longer name is tried first
 *  ("straight wall" before "wall", "window / شبابيك" before "door / باب"). */
export const ITEMS: [string, string, string][] = [
  ["honey\\s*comb|هني\\s*كومب|هنی\\s*کومب|ہنی\\s*کومب|ھنی\\s*کومب|हनी\\s*कॉम्ब|हनी\\s*कोम्ब", "هني كومب", "Honeycomb"],
  ["seedhi?\\s*deewar|straight\\s*wall|جدار\\s*مستقيم|جدار\\s*مستقیم|سیدھی\\s*دیوار|सीधी\\s*दीवार", "جدار مستقيم", "Straight wall"],
  ["s[ck]?off?it|sofet|سوفيت|سوفیت|سوفت|سوفٹ|سافٹ|سکوفٹ|सॉफिट|सोफिट|सोफ़िट", "سوفيت", "Soffit"],
  ["amood|amoot|amud|amod|column|pill?ar|piller|عمود|اموت|امود|ستون|پلر|پلّر|پِلر|کالم|अमूद|अमूत|आमूद|पिलर|पिल्लर", "عمود", "Column"],
  ["saqaf|saqf|sakaf|sagaf|ceiling|سقف|صقف|چھت|सकफ|सगफ|छत", "سقف", "Ceiling"],
  ["beam|kamra|camera|كمرة|کمرہ|کیمرہ|بیم|कैमरा|बीम", "كمرة", "Beam"],
  ["deewar|diwar|dewar|wall|jidar|جدار|دیوار|जेदार|जिदार|दीवार", "جدار", "Wall"],
  ["khirki|window|شبابيك|شبابیک|شباك|نافذة|کھڑکی|खिड़की|खिडकी", "شباك", "Window"],
  ["darwaza|darwaze|door|باب|دروازہ|دروازے|दरवाजा|दरवाज़ा", "باب", "Door"],
  ["zeena|stairs?|درج|سیڑھی|सीढ़ी", "درج", "Stairs"],
  ["decor|ديكور|دیکور|ڈیکور|डेकोर|डेकॉर", "ديكور", "Decor"],
];
const NAMES: [RegExp, string, string][] = ITEMS.map(([p, a, e]) => [new RegExp(p, "i"), a, e]);
export const elemName = (e: any, en: boolean) => { const t = String(e || "").trim(); const hit = NAMES.find(([re]) => re.test(t)); return hit ? (en ? hit[2] : hit[1]) : t; };

/** The paper: every entry on its own row with its working, grouped under "on the wall" and "on C-channel", a subtotal
 *  under each group, and the total at the end. Arabic for the site team, English for the owner. */
export function measureDoc(all: any[], who: string, project: string, en: boolean) {
  const X = (e: string, a: string) => (en ? e : a);
  const sysN = (k: string) => (k === "channel" ? X("On C-channel (steel)", "على القناة (حديد)") : k === "wall" ? X("On the wall (plain)", "على الجدار (سادة)") : X("Type not said", "غير محدد"));
  const lines = all.filter((l) => !mIsDed(l)), deds = all.filter(mIsDed);
  const anyDed = lines.some((l) => n0(l.deduct) > 0), anyQty = all.some((l) => mQty(l) > 1), anySys = all.some((l) => l.system);
  const cols = ["#", X("Item", "البند"), ...(anyQty ? [X("Count", "العدد")] : []), X("Length m", "الطول م"), X("Width m", "العرض م"), anyQty ? X("Count × length × width", "العدد × الطول × العرض") : X("Length × width", "الطول × العرض"), ...(anyDed ? [X("Deduction m²", "الخصم م²"), X("Area m²", "المساحة م²")] : [])];
  const blank = (first: string, last: string) => { const r = cols.map(() => ""); r[1] = first; r[cols.length - 1] = last; return r; };
  const rows: string[][] = []; let n = 0;
  const name = (l: any) => [elemName(l.element, false), String(l.place || "").trim()].filter(Boolean).join(" - ");
  const put = (ls: any[]) => ls.forEach((l) => rows.push([String(++n), name(l) || "-", ...(anyQty ? [String(mQty(l))] : []), sized(l) ? String(l.l) : "", sized(l) ? String(l.w) : "", money(mGross(l)), ...(anyDed ? [n0(l.deduct) ? money(n0(l.deduct)) : "", money(mArea(l))] : [])]));
  const groups = ["wall", "channel", ""].map((k) => ({ k, ls: lines.filter((l) => (l.system || "") === k) })).filter((g) => g.ls.length);
  const sub = (ls: any[]) => r2(ls.reduce((t, l) => t + mArea(l), 0));
  if (anySys) groups.forEach((g) => { rows.push(blank(`— ${sysN(g.k)} —`, "")); put(g.ls); rows.push(blank(`${X("Subtotal", "المجموع الفرعي")} · ${sysN(g.k)}`, money(sub(g.ls)))); });
  else put(lines);
  // The deductions have their own section: each door, window or opening on its own row, then what they take off.
  if (deds.length) {
    rows.push(blank(`— ${X("Deductions (doors, windows, openings)", "الخصم (أبواب، شبابيك، فتحات)")} —`, ""));
    deds.forEach((l) => { const sz = sized(l); rows.push([String(++n), [X("Deduction", "خصم"), name(l), anySys && l.system ? sysN(l.system) : ""].filter(Boolean).join(" - "), ...(anyQty ? [String(mQty(l))] : []), sz ? String(l.l) : "", sz ? String(l.w) : "", "− " + money(mGross(l)), ...(anyDed ? ["", ""] : [])]); });
    rows.push(blank(X("Total deductions", "مجموع الخصم"), "− " + money(-sub(deds))));
  }
  const net = (k: string) => sub(all.filter((l) => (l.system || "") === k));
  const sum: [string, string][] = [
    ...(deds.length ? [[X("Work m²", "مجموع الأعمال م²"), money(sub(lines))], [X("Deductions m²", "الخصم م²"), "− " + money(-sub(deds))]] as [string, string][] : []),
    ...(anySys ? ["wall", "channel", ""].filter((k) => all.some((l) => (l.system || "") === k)).map((k) => [`${sysN(k)} ${deds.length ? X("net m²", "الصافي م²") : X("m²", "م²")}`, money(net(k))] as [string, string]) : []),
    [X("Entries", "عدد البنود"), String(lines.length)], [deds.length ? X("Net total m²", "المجموع الصافي م²") : X("Total m²", "المجموع م²"), money(sub(all))]];
  return { title: `${X("Work measurement", "قياس أعمال")} - ${who || "-"} - ${project}`, cols, rows, sum, numCols: [] as number[] };
}

// ───────── the fast reader ─────────
// A plain entry ("عمود 3.20 0.60", "خصم باب 2 1", "5 عمود 4 ضرب 2", "حديد جدار 6 3") is read on the phone itself, at once,
// with no waiting for the server. It only answers when every word is one it knows and the numbers can mean one thing;
// anything else (a name, a place, an unclear sentence) returns null and goes to the full reader.
const Q_ELEM: [RegExp, string][] = ITEMS.map(([p, a]) => [new RegExp(p, "gi"), a]);
const Q_DED = /khasam|خصم|खसम/gi;
const Q_CHANNEL = /hadeed|hadid|channel|chanel|shanal|حديد|حدید|شانل|شینل|چینل|قناة|हदीद|चैनल/gi;
const Q_WALL = /\bsada\b|\bsaada\b|سادة|ساده|سادہ|सादा/gi;
const Q_M2 = /murabba|square|sq\.?\s*m|مربع|مربّع/gi;
const Q_FILL = /zarb|\bby\b|\bfi\b|\binto\b|guna|ضرب|في|فی|گنا|×|\*|\bx\b|tool|\bard\b|arz|طول|عرض|لمبائی|چوڑائی|meter|metre|میٹر|متر|ميتر|मीटर|\bka\b|\bki\b|\bke\b|\bpe\b|\bpar\b|\bor\b|\baur\b|کا|کی|کے|پر|پہ|اور|و|،|,|۔|\./gi;
const has = (re: RegExp, t: string) => { re.lastIndex = 0; const r = re.test(t); re.lastIndex = 0; return r; };
export function quickLine(raw: string): any | null {
  let t = " " + String(raw || "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/(\d)[٫,](\d)/g, "$1.$2") + " ";
  const ded = has(Q_DED, t); t = t.replace(Q_DED, " ");
  const m2 = has(Q_M2, t); t = t.replace(Q_M2, " ");
  // the numbers, in the order he said them, with where each one stood
  const nums: { v: number; at: number }[] = []; t = t.replace(/\d+(?:\.\d+)?/g, (m, at) => { nums.push({ v: Number(m), at }); return " ".repeat(m.length); });
  let element = "", elAt = -1;
  for (const [re, name] of Q_ELEM) { re.lastIndex = 0; const m = re.exec(t); re.lastIndex = 0; if (m) { if (element) return null; element = name; elAt = m.index; let n = 0; t = t.replace(re, (x) => { n++; return " ".repeat(x.length); }); if (n > 1) return null; } }
  const channel = has(Q_CHANNEL, t), wall = has(Q_WALL, t); if (channel && wall) return null;
  t = t.replace(Q_CHANNEL, " ").replace(Q_WALL, " ").replace(Q_FILL, " ");
  if (t.replace(/\s+/g, "")) return null; // a word it does not know: the full reader takes it
  if (nums.some((n) => !(n.v > 0) || n.v > 500)) return null;
  const base: any = { place: "", element, deduct: 0, system: channel ? "channel" : wall ? "wall" : "", ...(ded ? { ded: true } : {}) };
  const isDoor = element === "باب" || element === "شباك";
  if (isDoor && !ded) return null; // a door without the word khasam: ask the full reader rather than guess
  if (m2) return nums.length === 1 ? { ...base, qty: 1, l: 0, w: 0, m2: nums[0].v } : null;
  // "5 عمود 4.2": a number before the name and one after it is a count with ONE size heard, not a length and a width
  if (nums.length === 2) return elAt >= 0 && nums[0].at < elAt && nums[1].at > elAt ? null : { ...base, qty: 1, l: nums[0].v, w: nums[1].v };
  // "5 عمود 4 ضرب 2": a whole number said before the name is the count
  if (nums.length === 3 && elAt >= 0 && nums[0].at < elAt && nums[1].at > elAt && Number.isInteger(nums[0].v) && nums[0].v <= 200) return { ...base, qty: nums[0].v, l: nums[1].v, w: nums[2].v };
  if (nums.length === 1 && ded && !element) return { ...base, qty: 1, l: 0, w: 0, m2: nums[0].v }; // "خصم 1.5"
  return null;
}

/** What the microphone gets wrong on a measuring note is put right before it is read:
 *  "qisam / قسم" is always "khasam / خصم" (deduction) here, and "3 ishariya 20" is 3.20. */
/** Numbers said as words (Urdu, Hindi, Roman Urdu, Arabic), so "do ishariya char" can be written 2.4. */
const UR = "صفر زیرو ایک دو تین چار پانچ چھ سات آٹھ نو دس گیارہ بارہ تیرہ چودہ پندرہ سولہ سترہ اٹھارہ انیس بیس اکیس بائیس تئیس چوبیس پچیس چھبیس ستائیس اٹھائیس انتیس تیس اکتیس بتیس تینتیس چونتیس پینتیس چھتیس سینتیس اڑتیس انتالیس چالیس اکتالیس بیالیس تینتالیس چوالیس پینتالیس چھیالیس سینتالیس اڑتالیس انچاس پچاس اکاون باون تریپن چون پچپن چھپن ستاون اٹھاون انسٹھ ساٹھ اکسٹھ باسٹھ تریسٹھ چونسٹھ پینسٹھ چھیاسٹھ سڑسٹھ اڑسٹھ انہتر ستر اکہتر بہتر تہتر چوہتر پچھتر چھہتر ستتر اٹھہتر اناسی اسی اکیاسی بیاسی تراسی چوراسی پچاسی چھیاسی ستاسی اٹھاسی نواسی نوے اکانوے بانوے ترانوے چورانوے پچانوے چھیانوے ستانوے اٹھانوے ننانوے".split(" ");
const NUMW: Record<string, number> = {};
UR.forEach((w, i) => { NUMW[w] = i <= 1 ? 0 : i - 1; });
([["اک", 1], ["چھے", 6], ["چھہ", 6], ["اٹھ", 8], ["آٹھ", 8], ["سو", 100],
  ["zero", 0], ["ziro", 0], ["sifar", 0], ["ek", 1], ["aik", 1], ["do", 2], ["teen", 3], ["tin", 3], ["char", 4], ["chaar", 4], ["panch", 5], ["paanch", 5], ["chhe", 6], ["chay", 6], ["che", 6], ["saat", 7], ["sat", 7], ["aath", 8], ["ath", 8], ["nau", 9], ["no", 9], ["das", 10], ["gyarah", 11], ["barah", 12], ["terah", 13], ["chaudah", 14], ["pandrah", 15], ["solah", 16], ["satrah", 17], ["atharah", 18], ["unnees", 19], ["bees", 20], ["pachees", 25], ["pachis", 25], ["tees", 30], ["pantees", 35], ["chalees", 40], ["chalis", 40], ["pentalees", 45], ["pachas", 50], ["pachpan", 55], ["saath", 60], ["sath", 60], ["painsath", 65], ["sattar", 70], ["pachattar", 75], ["assi", 80], ["nabbe", 90], ["nawe", 90],
  ["शून्य", 0], ["ज़ीरो", 0], ["जीरो", 0], ["एक", 1], ["दो", 2], ["तीन", 3], ["चार", 4], ["पांच", 5], ["पाँच", 5], ["छह", 6], ["छः", 6], ["छे", 6], ["सात", 7], ["आठ", 8], ["नौ", 9], ["दस", 10], ["ग्यारह", 11], ["बारह", 12], ["तेरह", 13], ["चौदह", 14], ["पंद्रह", 15], ["सोलह", 16], ["सत्रह", 17], ["अठारह", 18], ["उन्नीस", 19], ["बीस", 20], ["पच्चीस", 25], ["तीस", 30], ["पैंतीस", 35], ["चालीस", 40], ["पैंतालीस", 45], ["पचास", 50], ["पचपन", 55], ["साठ", 60], ["पैंसठ", 65], ["सत्तर", 70], ["पचहत्तर", 75], ["अस्सी", 80], ["नब्बे", 90],
  ["واحد", 1], ["اثنين", 2], ["اثنان", 2], ["ثلاثة", 3], ["ثلاث", 3], ["اربعة", 4], ["أربعة", 4], ["خمسة", 5], ["ستة", 6], ["سبعة", 7], ["ثمانية", 8], ["تسعة", 9], ["عشرة", 10], ["عشرين", 20], ["خمسة وعشرين", 25], ["ثلاثين", 30], ["اربعين", 40], ["أربعين", 40], ["خمسين", 50], ["ستين", 60], ["سبعين", 70], ["ثمانين", 80], ["تسعين", 90]] as [string, number][]).forEach(([w, n]) => { NUMW[w] = n; });
const ISH = "ishariy[ae]|isharia|ashariya|asharia|ishariyah|اشاریہ|اشاریے|اشاریا|اشاريه|اشارية|اعشاریہ|عشاریہ|اعشارية|فاصلة|فاصله|point|پوائنٹ|پوانٹ|प्वाइंट|पॉइंट|पोइंट|इशारिया|इशारिये|इशारिए|ईशारिया|अशारिया|दशमलव";
/** Arabic-Indic, Persian and Hindi digits are written 0-9. */
export const asciiDigits = (t: string) => String(t || "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[०-९]/g, (d) => String("०१२३४५६७८९".indexOf(d))).replace(/(\d)[٫](\d)/g, "$1.$2");
const asNum = (w: string) => (/^\d+$/.test(w) ? w : NUMW[w] !== undefined ? String(NUMW[w]) : NUMW[w.toLowerCase()] !== undefined ? String(NUMW[w.toLowerCase()]) : "");
/** "3 ishariya 20", "do ishariya char", "2 اشاریہ چار" (how Abu and the supervisors say a point) are written 3.20 and 2.4,
 *  in every voice box of the app. Only the two words on each side of "ishariya" are touched, nothing else in the sentence. */
export const pointFix = (text: string) => asciiDigits(text).replace(new RegExp(`(\\d+|[\\p{L}\\p{M}]+)\\s*(?:${ISH})\\s*(\\d+|[\\p{L}\\p{M}]+)`, "giu"), (m, a, b) => { const x = asNum(a), y = asNum(b); return x && y ? `${x}.${y}` : m; });
export function voiceFix(text: string, khasam = true): string {
  let t = pointFix(text);
  if (!khasam) return t; // outside a measurement "qisam" may mean "type", so it is left as said
  t = t.replace(/قسم|کسم|كسم|خسم|قصم|حسم|کسام|خصام|قسام|खसम|कसम|क़िस्म|किस्म|क़सम/g, "خصم");
  return t.replace(/\b(qisam|kisam|qasam|kasam|qism|khasm|hasam|kasm|kassam|qasim)\b/gi, "khasam");
}
/** A note that is plainly a measurement (a column, a wall, a door to take off…), so "qisam" in it means khasam. */
export const looksLikeMeasure = (t: string) => /عمود|سقف|جدار|كمرة|کیمرہ|باب|شباك|شبابيك|شبابیک|خصم|khasam|amood|amud|saqaf|jidar|deewar|diwar|darwaz|door|window|column|ceiling|wall|پیمائش|पैमाइश|खसम|अमूद|जेदार|دروازہ|دروازے|کھڑکی|دیوار|ستون|چھت|meter\s*(kr|kar)/i.test(String(t || ""));

/** A sentence that changes what is already on the sheet ("line 3 delete", "5 amood wale 4 kar do", "badal do"). Such a sentence
 *  is read together with the rows already written, so the right row is changed; new entries in it are still added. */
export const EDIT_SAID = /\b(edit|change|chenge|badal|badlo|badl|tabdeel|delete|hata|hatao|remove|kam\s*kar|ziyada|zyada|ziada|barha|ghata|theek\s*kar|thik\s*kar|sahi\s*kar|correct|replace|instead|row|line|number|nambar|wala|wali|wale|teesri|doosri|dusri|pehli|aakhri|akhri|pichli)\b|بدل|تبدیل|تبديل|غير|عدل|تعديل|احذف|حذف|امسح|ہٹا|مٹا|نکال|کینسل|کم\s*کر|زیادہ|زياده|بڑھا|گھٹا|ٹھیک\s*کر|صحیح\s*کر|درست|لائن|سطر|نمبر|کی\s*جگہ|بجائے|والا|والی|والے|پہلی|دوسری|تیسری|چوتھی|پانچویں|آخری|پچھلی|بدلو|ڈیلیٹ|ڈلیٹ|ایڈٹ|چینج\s*کر|ریموو|کریکٹ|اپڈیٹ|बदल|हटा|मिटा|लाइन|नंबर|ठीक\s*कर|सही\s*कर|चेंज|एडिट|डिलीट|कम\s*कर|ज़्यादा|ज्यादा|बढ़ा|वाला|वाली|वाले|आखिरी|पिछली/i;
/** What each kind of sheet lets a spoken correction change. */
export const EDIT_FIELDS: Record<string, string[]> = { measure: ["element", "place", "qty", "l", "w", "m2", "ded", "system"], stone: ["stone", "place", "w", "l", "qty", "note"], material: ["name", "size", "qty", "unit", "note"] };
/** The steps the reader sent back, applied to the rows as they stand: changes and deletions by the row number he saw,
 *  new rows at the end. `make` turns a new row into the sheet's own shape. What changed is listed so it can be said back. */
export function applyEdits(rows: any[], ops: any[], kind: string, make: (l: any) => any) {
  const ok = EDIT_FIELDS[kind] || [], next = rows.map((l) => ({ ...l })), gone = new Set<number>(), changed = new Set<number>(); const added: any[] = [];
  for (const o of ops || []) {
    const i = Math.round(Number(o?.row)) - 1, has = i >= 0 && i < next.length;
    if (o?.op === "del" && has) gone.add(i);
    else if (o?.op === "set" && has && o.set && typeof o.set === "object") {
      for (const [k, v] of Object.entries(o.set)) if (ok.includes(k)) next[i][k] = k === "ded" ? !!v : v;
      if (o.set.ded === false) delete next[i].ded;
      if ((n0(o.set.l) > 0 || n0(o.set.w) > 0) && !("m2" in o.set)) delete next[i].m2; // a new size replaces an area said before
      changed.add(i);
    } else if (o?.op === "plus" && has && ["qty", "l", "w", "m2"].includes(o.field) && Number.isFinite(Number(o.by))) {
      const base = o.field === "qty" ? (kind === "measure" ? mQty(next[i]) : n0(next[i].qty)) : n0(next[i][o.field]);
      const v = r2(base + Number(o.by)); if (v > 0) { next[i][o.field] = v; changed.add(i); } else if (o.field === "qty") gone.add(i);
    } else if (o?.op === "add" && o.line && typeof o.line === "object") added.push(make(o.line));
  }
  return { lines: [...next.filter((_, i) => !gone.has(i)), ...added], changed: [...changed].filter((i) => !gone.has(i)).map((i) => i + 1), removed: [...gone].map((i) => i + 1), added };
}
/** The sentence names a measured item or a deduction ("khasam hata do", "amood wala hata do"), so it is about one row. */
export const namesItem = (t: string) => /khasam|خصم|खसम|qisam|قسم|کسم/i.test(t) || NAMES.some(([re]) => re.test(t));
/** Number words written as digits, word by word ("تیس ساٹھ" → "30 60", "das pathar" → "10 pathar"); everything else is kept. */
export const digitsOf = (t: string) => asciiDigits(t).split(/(\s+)/).map((w) => (/\s/.test(w) ? w : asNum(w) || w)).join("");
