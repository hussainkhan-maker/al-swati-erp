// The site papers (a subcontractor's measurement, stone sizes, a material order) as a clean page, not a grid of boxes:
// the company and the title at the top, then every item numbered 1, 2, 3 on its own line with its working and its m²,
// a short subtotal under each part, and the totals at the end. Always in Arabic; only the digits are Western.
import { COMPANY } from "../config";
import { money, num, r2 } from "./fmt";
import { elemName, mArea, mGross, mIsDed, mQty, mSized } from "./measure";

const n0 = (v: any) => { const x = num(v); return Number.isFinite(x) ? x : 0; };
const esc = (v: any) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

export type PaperItem = { name: string; sub?: string; work?: string; value: string; neg?: boolean };
export type PaperPart = { title?: string; items: PaperItem[]; total?: [string, string] };
export type Paper = { title: string; meta: [string, string][]; parts: PaperPart[]; totals: [string, string][]; big?: [string, string]; sign?: string[] };

/** A number keeps its own order inside Arabic text ("42.00 م²", "− 2.00 م²", "10 حبة"). */
const val = (v: any) => esc(v).replace(/(−\s?)?\d[\d.,]*(\s*×\s*\d[\d.,]*)*/g, (m) => `<bdi dir="ltr">${m.replace(/^−\s/, "−")}</bdi>`); // "30 × 60" is read as written, left to right
/** "5 × 4.2 × 2" stays left to right; a working with words in it ("10 حبة") is written like the rest of the line. */
const wk = (v: any) => (/[\u0600-\u06FF]/.test(String(v || "")) ? `<span class="wk">${val(v)}</span>` : `<span class="wk n">${esc(v)}</span>`);
/** The date and time on the phone (Riyadh), day first: 01/12/2026. */
const today = () => { const d = new Date(), z = (x: number) => String(x).padStart(2, "0"); return `${z(d.getDate())}/${z(d.getMonth() + 1)}/${d.getFullYear()}`; };
const now = () => { const d = new Date(), z = (x: number) => String(x).padStart(2, "0"); return `${today()} ${z(d.getHours())}:${z(d.getMinutes())}`; };

export function paperHTML(p: Paper, by: string) {
  let n = 0;
  const item = (it: PaperItem) => `<div class="it${it.neg ? " neg" : ""}"><span class="no">${++n}</span><span class="nm">${val(it.name)}${it.sub ? `<small>${esc(it.sub)}</small>` : ""}</span>${wk(it.work || "")}<span class="val">${val(it.value)}</span></div>`;
  const part = (s: PaperPart) => `${s.title ? `<h2>${esc(s.title)}</h2>` : ""}${s.items.map(item).join("")}${s.total ? `<div class="sub"><span>${esc(s.total[0])}</span><span class="v">${val(s.total[1])}</span></div>` : ""}`;
  const logo = COMPANY.logoDataUri ? `<img class="logo" src="${COMPANY.logoDataUri}">` : "";
  return `<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>${esc(p.title)}</title><style>
  @page{size:A4;margin:16mm 15mm}
  *{box-sizing:border-box}
  body{font-family:"Noto Naskh Arabic","Noto Sans Arabic","Geeza Pro",Tahoma,Arial,sans-serif;color:#1d1d1d;font-size:13px;line-height:1.6;margin:0;padding:8px}
  .top{display:flex;justify-content:space-between;align-items:center;padding-bottom:10px;border-bottom:2px solid #1d1d1d}
  .co b{font-size:17px;display:block}.co span{font-size:11px;color:#777}
  .logo{height:38px}
  h1{font-size:22px;margin:20px 0 6px;font-weight:800}
  .meta{display:flex;flex-wrap:wrap;gap:4px 30px;color:#555;font-size:12.5px;margin-bottom:6px}
  .meta b{color:#1d1d1d;font-weight:700}
  h2{font-size:14.5px;margin:22px 0 4px;color:#0E6B5C;font-weight:800}
  .it{display:grid;grid-template-columns:24px 1fr auto 118px;column-gap:16px;align-items:baseline;padding:5px 0;page-break-inside:avoid}
  .no{color:#999;font-variant-numeric:tabular-nums}
  .nm{font-weight:700}.nm small{display:block;font-weight:400;color:#777;font-size:11.5px;line-height:1.4}
  .wk,.val,.v{white-space:nowrap;font-variant-numeric:tabular-nums}
  .wk{color:#555}.wk.n{direction:ltr;unicode-bidi:isolate}
  .val{text-align:left;font-weight:700}
  .neg .nm,.neg .val{color:#9B2C22}
  .sub{display:flex;justify-content:space-between;margin-top:4px;padding-top:6px;border-top:1px solid #d9d9d9;font-weight:800;page-break-inside:avoid}
  .tot{margin-top:28px;margin-inline-start:auto;width:60%;page-break-inside:avoid}
  .tot div{display:flex;justify-content:space-between;padding:3px 0}
  .tot .big{font-size:17px;font-weight:800;border-top:2px solid #1d1d1d;padding-top:8px;margin-top:6px}
  .sign{display:flex;gap:48px;margin-top:56px;page-break-inside:avoid}.sign div{flex:1;border-top:1px solid #999;padding-top:6px;color:#555;font-size:12px}
  .foot{margin-top:30px;font-size:9.5px;color:#aaa}
  </style></head><body>
  <div class="top"><div class="co"><b>${esc(COMPANY.nameAr)}</b><span>${esc(COMPANY.name)}${COMPANY.details.startsWith("[") ? "" : " · " + esc(COMPANY.details)}</span></div>${logo}</div>
  <h1>${esc(p.title)}</h1>
  <div class="meta">${p.meta.filter((m) => String(m[1] || "").trim()).map((m) => `<span>${esc(m[0])}: <b>${esc(m[1])}</b></span>`).join("")}</div>
  ${p.parts.map(part).join("")}
  <div class="tot">${p.totals.map((t) => `<div><span>${esc(t[0])}</span><span class="v">${val(t[1])}</span></div>`).join("")}${p.big ? `<div class="big"><span>${esc(p.big[0])}</span><span class="v">${val(p.big[1])}</span></div>` : ""}</div>
  ${p.sign?.length ? `<div class="sign">${p.sign.map((s) => `<div>${esc(s)}</div>`).join("")}</div>` : ""}
  <div class="foot">${esc(by)} · <bdi dir="ltr">${now()}</bdi></div>
  </body></html>`;
}

const M2 = (v: number) => `${money(v)} م²`;
const sysName = (k: string) => (k === "channel" ? "على القناة (حديد)" : k === "wall" ? "على الجدار (سادة)" : "غير محدد");

/** A subcontractor's measurement: plain work and C-channel work in their own parts with a subtotal each, the khasam
 *  (doors, windows, openings) in its own part, then work − khasam = net. */
export function measurePaper(all: any[], who: string, project: string): Paper {
  const work = all.filter((l) => !mIsDed(l)), deds = all.filter(mIsDed), anySys = all.some((l) => l.system);
  const sum = (ls: any[]) => r2(ls.reduce((t, l) => t + mArea(l), 0));
  const it = (l: any, neg = false): PaperItem => {
    const name = elemName(l.element, false), place = String(l.place || "").trim();
    const working = mSized(l) ? `${mQty(l) > 1 ? mQty(l) + " × " : ""}${l.l} × ${l.w}${n0(l.deduct) ? ` − ${l.deduct}` : ""}` : `${mQty(l) > 1 ? mQty(l) + " × " : ""}${money(n0(l.m2))}`;
    return { name: neg ? `خصم${name ? " · " + name : ""}` : name || place || "بند", sub: [name ? place : "", neg && anySys && l.system ? sysName(l.system) : ""].filter(Boolean).join(" · "), work: working, value: neg ? `− ${M2(mGross(l))}` : M2(mArea(l)), neg };
  };
  const parts: PaperPart[] = anySys
    ? ["wall", "channel", ""].map((k) => work.filter((l) => (l.system || "") === k)).map((ls, i) => ({ k: ["wall", "channel", ""][i], ls })).filter((g) => g.ls.length).map((g) => ({ title: sysName(g.k), items: g.ls.map((l) => it(l)), total: [`المجموع الفرعي · ${sysName(g.k)}`, M2(sum(g.ls))] as [string, string] }))
    : [{ title: deds.length ? "الأعمال" : undefined, items: work.map((l) => it(l)), ...(deds.length ? { total: ["مجموع الأعمال", M2(sum(work))] as [string, string] } : {}) }];
  if (deds.length) parts.push({ title: "الخصم (أبواب، شبابيك، فتحات)", items: deds.map((l) => it(l, true)), total: ["مجموع الخصم", `− ${M2(-sum(deds))}`] });
  // A khasam with no fixing named comes off the biggest part, as the app does when the m² are approved.
  const nets = ["wall", "channel", ""].map((k) => ({ k, m2: sum(all.filter((l) => (l.system || "") === k)) })).filter((g) => g.m2 !== 0);
  const pos = nets.filter((g) => g.m2 > 0).sort((a, b) => b.m2 - a.m2); if (pos[0]) for (const g of nets.filter((x) => x.m2 < 0)) pos[0].m2 = r2(pos[0].m2 + g.m2);
  const totals: [string, string][] = [
    ...(deds.length ? [["مجموع الأعمال", M2(sum(work))], ["الخصم", `− ${M2(-sum(deds))}`]] as [string, string][] : []),
    ...(anySys ? nets.filter((g) => g.m2 > 0).map((g) => [`الصافي ${sysName(g.k)}`, M2(g.m2)] as [string, string]) : []),
    ["عدد البنود", String(work.length)],
  ];
  return { title: "قياس أعمال المقاول", meta: [["المشروع", project], ["المقاول", who], ["التاريخ", today()]], parts, totals, big: [deds.length ? "المجموع الصافي" : "المجموع", M2(sum(all))], sign: ["توقيع المشرف", "توقيع المقاول"] };
}

/** Stone sizes: one part per stone (حجر اصفر مسمفر…), each size with its pieces and m², then the totals. */
export function stonePaper(lines: any[], who: string, project: string): Paper {
  const m2 = (l: any) => r2((n0(l.l) * n0(l.w) * n0(l.qty)) / 10000);
  const kinds = [...new Set(lines.map((l) => String(l.stone || "").trim()))];
  const parts: PaperPart[] = kinds.map((k) => { const ls = lines.filter((l) => String(l.stone || "").trim() === k); return {
    title: k || (kinds.length > 1 ? "نوع الحجر غير محدد" : undefined),
    items: ls.map((l) => ({ name: `${l.w} × ${l.l} سم`, sub: [l.place, l.note].map((x) => String(x || "").trim()).filter(Boolean).join(" · "), work: `${n0(l.qty)} حبة`, value: M2(m2(l)) })),
    ...(kinds.length > 1 ? { total: [`${k || "غير محدد"} · ${ls.reduce((t, l) => t + n0(l.qty), 0)} حبة`, M2(r2(ls.reduce((t, l) => t + m2(l), 0)))] as [string, string] } : {}),
  }; });
  const pieces = lines.reduce((t, l) => t + n0(l.qty), 0), total = r2(lines.reduce((t, l) => t + m2(l), 0));
  return { title: "مقاسات الحجر", meta: [["المشروع", project], ["المورد", who], ["التاريخ", today()]], parts, totals: [["عدد القطع", `${pieces} حبة`]], big: ["المجموع", M2(total)] };
}

/** A material order: each item with its size and how many. */
export function materialPaper(lines: any[], who: string, project: string): Paper {
  return { title: "طلب مواد", meta: [["المشروع", project], ["المورد", who], ["التاريخ", today()]],
    parts: [{ items: lines.map((l) => ({ name: String(l.name || "").trim() || "-", sub: [l.size, l.note].map((x) => String(x || "").trim()).filter(Boolean).join(" · "), value: `${l.qty ?? ""} ${l.unit || ""}`.trim() })) }],
    totals: [], big: ["عدد البنود", String(lines.length)] };
}
