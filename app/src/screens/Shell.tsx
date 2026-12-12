// The frame around every account: bottom tabs, offline / waiting banners, fingerprint lock, 06:00–18:00 location.
import Catch from "../components/Catch";
import { setErrorContext } from "../lib/errors";
import * as LocalAuthentication from "expo-local-authentication";
import { Platform } from "react-native";
import React, { useEffect, useRef, useState } from "react";
import { Animated, AppState, BackHandler, Easing, Linking, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFlows } from "../components/Flows";
import { useData } from "../lib/data";
import { startTracking } from "../lib/location";
import { supabase } from "../lib/supabase";
import { lacksVoice, openVoiceSettings } from "../lib/talk";
import { speechLang } from "../lib/i18n";
import { useAutopilot } from "../lib/pipeline";
import { priceHint } from "./Quotes";
import Svg, { Path } from "react-native-svg";
import { Btn, Card, DEEP, H2, Icon, Rise, Screen, T, Tile, Toasts, useColors, useDir, useWide, Wordmark } from "../ui";
import * as Abu from "./Abu";
import * as Admin from "./Admin";
import Agents from "./Agents";
import * as Eng from "./Engineer";
import Prices from "./Prices";
import Growth from "./Growth";
import Inbox from "./Inbox";
import { onPushOpen, registerWorker, setFocus, setIconNumber } from "../lib/push";
import Queries from "./Queries";
import RFIs from "./RFIs";
import Quotes from "./Quotes";
import * as Sup from "./Supervisor";
import Suppliers from "./Suppliers";
import Sheets from "./Sheets";

type TabDef = { key: string; label: string; icon: string; C: React.ComponentType<any> };
function MoreAdmin({ go }: { go: (k: string) => void }) {
  return (
    <Screen>
      <H2>More</H2>
      {([["Site", [["folder", "Projects", "Company, fee, sites, subcontractors", "projects"], ["ruler", "Orders & measurements", "Material orders, stone sizes, contractor meters", "sheets"], ["pin", "Team on site", "Live 06:00–18:00", "team"]]],
         ["Sales", [["inbox", "RFIs", "Questions to consultants, follow-ups", "rfis"], ["spark", "Growth", "Blog for Google, videos, outreach", "growth"]]],
         ["Buying", [["truck", "Suppliers", "Directory and price requests", "suppliers"], ["tag", "Materials & prices", "Invoices, Abu's rates, AI estimates", "prices"]]],
         ["Company", [["cash", "Entries", "Payments, purchases and work entries", "money"], ["spark", "Tools & settings", "Contract check, compare quotations, your rules", "agents"], ["people", "People", "Add Abu, engineers, supervisors", "people"], ["log", "Audit log", "Every change, by whom", "audit"]]]] as [string, string[][]][]).map(([g, items], gi) => (
        <Rise key={g} i={gi} style={{ gap: 8 }}>
          <T size={13} bold muted>{g}</T>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
            {items.map(([icon, title, sub, k]) => <Tile key={k} icon={icon} title={title} sub={sub} onPress={() => go(k)} />)}
          </View>
        </Rise>))}
    </Screen>
  );
}

const TABS: Record<string, TabDef[]> = {
  admin: [
    { key: "home", label: "Home", icon: "home", C: Admin.Dashboard },
    { key: "inbox", label: "Approvals", icon: "check", C: Inbox },
    { key: "queries", label: "Queries", icon: "inbox", C: Queries },
    { key: "quotes", label: "Quotations", icon: "doc", C: Quotes },
    { key: "more", label: "More", icon: "log", C: MoreAdmin },
  ],
  abu: [
    { key: "home", label: "الرئيسية", icon: "home", C: Abu.Home },
    { key: "money", label: "الحسابات", icon: "cash", C: Abu.Money },
    { key: "vat", label: "الضريبة", icon: "pct", C: Abu.Vat },
    { key: "sheets", label: "الطلبات", icon: "ruler", C: Sheets },
    { key: "suppliers", label: "الموردون", icon: "truck", C: Suppliers },
    { key: "quotes", label: "العروض", icon: "doc", C: Quotes },
  ],
  engineer: [
    { key: "progress", label: "Progress", icon: "ruler", C: Eng.Progress },
    { key: "docs", label: "Drawings", icon: "folder", C: Eng.Docs },
  ],
  supervisor: [
    { key: "home", label: "ہوم", icon: "home", C: Sup.Home },
    { key: "sheets", label: "آرڈر / پیمائش", icon: "ruler", C: Sheets },
    { key: "week", label: "ہفتہ", icon: "log", C: Sup.Week },
    { key: "report", label: "رپورٹ", icon: "doc", C: Sup.Report },
  ],
};
const SUB_LABEL: Record<string, string> = { money: "Entries", sheets: "Orders & measurements", rfis: "RFIs", growth: "Growth", projects: "Projects", suppliers: "Suppliers", prices: "Prices", agents: "Tools & settings", people: "People", team: "Team on site", audit: "Audit log" };
const SUB_ICON: Record<string, string> = { money: "cash", sheets: "ruler", rfis: "inbox", growth: "spark", projects: "folder", suppliers: "truck", prices: "tag", agents: "spark", people: "people", team: "pin", audit: "log" };
const SUBS: Record<string, React.ComponentType<any>> = { money: Admin.Money, sheets: Sheets, rfis: RFIs, growth: Growth, projects: Admin.Projects, suppliers: Suppliers, prices: Prices, agents: Agents, people: Admin.People, team: Admin.Team, audit: Admin.Audit };

// The phone app knows which build it is; when a newer one is on the download page it says so at the top, and one tap
// downloads it. This link always gives the newest version, so nobody needs a new link again.
const BUILD = Number(process.env.EXPO_PUBLIC_BUILD || 0);
export const APK_LATEST = "https://github.com/hussainkhan-maker/al-swati-erp/releases/latest/download/AL-Swati.apk";
function useNewerApp() {
  const [newer, setNewer] = useState("");
  useEffect(() => {
    if (Platform.OS !== "android" || !BUILD) return;
    const check = () => fetch("https://api.github.com/repos/hussainkhan-maker/al-swati-erp/releases/latest").then((r) => (r.ok ? r.json() : null)).then((j) => { const n = Number(String(j?.tag_name || "").split(".").pop()); if (n > BUILD) setNewer(String(j.tag_name)); }).catch(() => {});
    check(); const s = AppState.addEventListener("change", (st) => { if (st === "active") check(); }); return () => s.remove();
  }, []);
  return newer;
}

export default function Shell() {
  const { role, online, pending, failed, dropFailed, t } = useData(); const c = useColors(); const { row } = useDir();
  const { lang, profile, d } = useData();
  const newer = useNewerApp();
  // The phone has no voice for the language the app talks in (often: no Urdu voice): say how to add it, once a session.
  const { vlang } = useData(); const [noVoice, setNoVoice] = useState(false);
  useEffect(() => { if (role !== "admin") lacksVoice(speechLang(vlang)).then(setNoVoice, () => {}); }, [vlang]);
  const inboxN = role === "admin" ? ((d.agent_inbox || []) as any[]).filter((x) => x.kind !== "request" && x.status === "waiting").length : 0;
  useAutopilot(priceHint); // reads new client queries and drafts their quotations by itself
  const ABU_LABELS: Record<string, [string, string, string]> = { home: ["الرئيسية", "ہوم", "Home"], money: ["الحسابات", "حسابات", "Accounts"], vat: ["الضريبة", "VAT", "VAT"], sheets: ["الطلبات والقياس", "آرڈر / پیمائش", "Orders"], suppliers: ["الموردون", "سپلائرز", "Suppliers"], quotes: ["العروض", "کوٹیشن", "Quotes"] };
  const tabs = role === "abu" ? TABS.abu.map((x) => ({ ...x, label: ABU_LABELS[x.key][lang === "ur" ? 1 : lang === "en" ? 2 : 0] })) : TABS[role];
  // Back from "Sign in with Microsoft" (Outlook link): open Client queries, where the link is finished.
  // Back from "Sign in with Google" (state "g.…", Search Console link, or "y.…", YouTube): open Growth, where that link is finished.
  const backState = Platform.OS === "web" ? new URLSearchParams(globalThis.location?.search || "").get("state") || "" : "";
  const toGrowth = /^[gy]\./.test(backState);   // "g." Search Console, "y." YouTube
  // A tapped phone notification opens the app on the page it names ("?go=inbox": Approvals).
  const goTo = Platform.OS === "web" ? new URLSearchParams(globalThis.location?.search || "").get("go") || "" : "";
  const goId = Platform.OS === "web" ? new URLSearchParams(globalThis.location?.search || "").get("id") || "" : "";
  const [tab, setTab] = useState(() => (goTo && tabs.some((x: any) => x.key === goTo) ? goTo : backState && !toGrowth && tabs.some((x: any) => x.key === "queries") ? "queries" : tabs[0].key)), [sub, setSub] = useState<string | null>(() => (toGrowth && role === "admin" ? "growth" : null));
  useEffect(() => {
    if (Platform.OS !== "web") return;
    registerWorker();
    if (goId) setFocus(goId);
    if (goTo) try { const u = new URL(globalThis.location.href); u.searchParams.delete("go"); u.searchParams.delete("id"); globalThis.history?.replaceState?.(null, "", u.toString()); } catch { /* keep the address */ }
    return onPushOpen((k, id) => { if (id) setFocus(id); if (tabs.some((x: any) => x.key === k)) { setSub(null); setTab(k); } });
  }, []);
  useEffect(() => { if (role === "admin") setIconNumber(inboxN); }, [inboxN]);
  const [locked, setLocked] = useState(true);
  const bgAt = useRef(0);
  const flows = useFlows();
  const wide = useWide() && Platform.OS === "web";
  // Laptop: a short opening animation (logo fades and grows on deep green).
  const [intro, setIntro] = useState(Platform.OS === "web");
  const introV = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!intro) return;
    Animated.sequence([Animated.timing(introV, { toValue: 1, duration: 650, easing: Easing.out(Easing.cubic), useNativeDriver: false }), Animated.delay(1500)]).start(() => setIntro(false));
  }, []);
  // Phone back button: first close the open page, then go to the first tab; only then leave the app.
  const nav = useRef({ tab, sub }); nav.current = { tab, sub };
  useEffect(() => {
    const h = BackHandler.addEventListener("hardwareBackPress", () => {
      if (nav.current.sub) { setSub(null); return true; }
      if (nav.current.tab !== tabs[0].key) { setTab(tabs[0].key); return true; }
      return false;
    });
    return () => h.remove();
  }, []);

  const unlock = async () => {
    // Laptop / web: no fingerprint reader, the email code is the lock.
    if (Platform.OS === "web") { setLocked(false); return; }
    try {
      // Opens with whatever the phone itself uses: Face ID, fingerprint, or the phone's PIN / pattern.
      const level = await LocalAuthentication.getEnrolledLevelAsync();
      if (level === LocalAuthentication.SecurityLevel.NONE) { setLocked(false); return; }
      const r = await LocalAuthentication.authenticateAsync({ promptMessage: "AL-Swati", cancelLabel: t("cancel"), disableDeviceFallback: false });
      if (r.success) setLocked(false);
    } catch { setLocked(false); }
  };
  useEffect(() => {
    unlock();
    if (Platform.OS !== "web" && (role === "supervisor" || role === "engineer")) startTracking().catch(() => {});
    const s = AppState.addEventListener("change", (st) => {
      if (st === "background") bgAt.current = Date.now();
      if (st === "active" && bgAt.current && Date.now() - bgAt.current > 3 * 60e3) { setLocked(true); unlock(); }
    });
    // The owner's choice (1 Dec 2026): nobody is signed out by the app, on the phone or the laptop, until they sign out
    // themselves. The phone's own fingerprint / PIN still opens the app after 3 minutes away.
    return () => { s.remove(); };
  }, []);

  if (locked) return (
    <SafeAreaView style={{ flex: 1, backgroundColor: c.bg, alignItems: "center", justifyContent: "center", gap: 16, padding: 24 }}>
      <Icon name="check" size={48} color={c.accent} />
      <Btn big kind="primary" title="Unlock / افتح / کھولیں" onPress={unlock} style={{ alignSelf: "stretch" }} />
      <Btn kind="ghost" title={lang === "ar" ? "خروج" : lang === "ur" ? "سائن آؤٹ" : "Sign out"} onPress={() => supabase.auth.signOut({ scope: "local" })} />
      {role === "admin" ? <Btn kind="ghost" title={lang === "ar" ? "خروج من كل الأجهزة" : lang === "ur" ? "سب فون اور لیپ ٹاپ سے سائن آؤٹ" : "Sign out on every device"} onPress={() => supabase.auth.signOut({ scope: "global" })} /> : null}
    </SafeAreaView>
  );

  if (intro) return (
    <View style={{ flex: 1, backgroundColor: DEEP.bg, alignItems: "center", justifyContent: "center" }}>
      <Animated.View style={{ opacity: introV, transform: [{ scale: introV.interpolate({ inputRange: [0, 1], outputRange: [0.85, 1] }) }], alignItems: "center", gap: 8 }}>
        <Wordmark size={54} />
      </Animated.View>
    </View>
  );

  const cur = tabs.find((x) => x.key === tab) || tabs[0];
  setErrorContext(sub || cur.key, role); // which page an error came from
  const Body = sub ? SUBS[sub] : cur.C;
  // Laptop sidebar: every main page in one list (admin's "More" pages are listed directly).
  const T_ = (k: string) => { const x = tabs.find((y) => y.key === k)!; return { key: k, label: x.label, icon: x.icon, isSub: false }; };
  const S_ = (k: string) => ({ key: k, label: SUB_LABEL[k], icon: SUB_ICON[k], isSub: true });
  // Admin sidebar order: what is used most first; the list of all entries near the end.
  // Admin sidebar in groups, in the order the work happens: sales → site → money → company.
  const groups: [string, any[]][] = role === "admin"
    ? [["", [T_("home"), T_("inbox")]], ["Sales", [T_("queries"), T_("quotes"), S_("rfis"), S_("growth")]], ["Site", [S_("projects"), S_("sheets"), S_("team")]],
       ["Buying", [S_("suppliers"), S_("prices")]], ["Money", [S_("money")]], ["Company", [S_("people"), S_("agents"), S_("audit")]]]
    : [["", tabs.map((x) => ({ key: x.key, label: x.label, icon: x.icon, isSub: false }))]];
  const initials = String(profile?.name || "AS").split(/\s+/).map((w: string) => w[0]).join("").slice(0, 2).toUpperCase();
  const pageLabel = sub ? SUB_LABEL[sub] || sub : cur.label;
  const pageGroup = groups.find(([, items]) => items.some((x: any) => x.key === (sub || cur.key)))?.[0] || "";
  // Laptop top bar: where you are on the left, the AI helper on the right.
  const topbar = wide && (
    <View style={{ height: 60, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 32, backgroundColor: c.surface, borderBottomWidth: 1, borderColor: c.line }}>
      <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8 }}>
        {pageGroup ? <><Text style={{ color: c.muted, fontSize: 14 }}>{pageGroup}</Text><Text style={{ color: c.line, fontSize: 14 }}>/</Text></> : null}
        <Text style={{ color: c.ink, fontSize: 14, fontWeight: "600" }}>{pageLabel}</Text>
      </View>
      <Text style={{ color: c.muted, fontSize: 13 }}>{new Date().toLocaleDateString("en", { weekday: "short", day: "numeric", month: "short" })}</Text>
      <Btn icon={<Icon name="spark" size={16} color={c.accent} />} title={lang === "ar" ? "اسأل المساعد" : lang === "ur" ? "مددگار سے پوچھیں" : "Ask AI"} onPress={() => flows("ask", { page: pageLabel })} />
    </View>
  );
  const sidebar = wide && (
    <View style={{ width: 232, backgroundColor: DEEP.bg, paddingVertical: 18, paddingHorizontal: 12, overflow: "hidden" }}>
      <Veins />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 8, marginBottom: 18 }}>
        <View style={{ width: 34, height: 34, borderRadius: 6, borderWidth: 1.5, borderColor: DEEP.glow, alignItems: "center", justifyContent: "center" }}><Text style={{ color: DEEP.glow, fontSize: 13, fontWeight: "600", letterSpacing: 0.5 }}>AS</Text></View>
        <View><Text style={{ color: DEEP.ink, fontSize: 16, fontWeight: "600" }}>Al-Swati</Text><Text style={{ color: DEEP.muted, fontSize: 12 }}>Contracting</Text></View>
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 2 }}>
        {groups.map(([g, items]) => (
          <View key={g || "top"} style={{ gap: 2, marginBottom: 10 }}>
            {g ? <Text style={{ color: DEEP.muted, fontSize: 12, fontWeight: "500", paddingHorizontal: 10, paddingTop: 4, paddingBottom: 4, opacity: 0.85 }}>{g}</Text> : null}
            {items.map((x: any) => {
              const on = x.isSub ? sub === x.key : !sub && cur.key === x.key;
              return (
                <Pressable key={x.key} onPress={() => { if (x.isSub) setSub(x.key); else { setSub(null); setTab(x.key); } }}
                  style={({ hovered }: any) => ({ flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, paddingHorizontal: 10, borderRadius: 6, backgroundColor: on ? "rgba(255,255,255,0.10)" : hovered ? "rgba(255,255,255,0.05)" : "transparent", borderLeftWidth: 3, borderLeftColor: on ? DEEP.glow : "transparent", cursor: "pointer", transitionProperty: "background-color, border-color, transform", transitionDuration: "180ms", transform: [{ translateX: hovered && !on ? 3 : 0 }] } as any)}>
                  <Icon name={x.icon} size={17} color={on ? DEEP.ink : DEEP.muted} />
                  <Text style={{ flex: 1, color: on ? "#FFFFFF" : DEEP.ink, opacity: on ? 1 : 0.86, fontSize: 14, fontWeight: on ? "600" : "400" }}>{x.label}</Text>
                  {x.key === "inbox" && inboxN ? <View style={{ minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, backgroundColor: DEEP.glow, alignItems: "center", justifyContent: "center" }}><Text style={{ fontSize: 11, fontWeight: "700", color: "#13202E" }}>{inboxN}</Text></View> : null}
                </Pressable>
              );
            })}
          </View>
        ))}
      </ScrollView>
      <View style={{ borderTopWidth: 1, borderColor: "rgba(255,255,255,0.10)", paddingTop: 12, paddingHorizontal: 8, flexDirection: "row", alignItems: "center", gap: 10 }}>
        <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: DEEP.bg2, alignItems: "center", justifyContent: "center" }}><Text style={{ color: DEEP.glow, fontSize: 13, fontWeight: "600" }}>{initials}</Text></View>
        <View style={{ flex: 1 }}><Text numberOfLines={1} style={{ color: DEEP.ink, fontSize: 13, fontWeight: "600" }}>{profile?.name || "Signed in"}</Text>
          <Pressable onPress={() => supabase.auth.signOut({ scope: "local" })} style={{ cursor: "pointer" } as any}><Text style={{ color: DEEP.muted, fontSize: 12 }}>{lang === "ar" ? "خروج" : lang === "ur" ? "سائن آؤٹ" : "Sign out"}</Text></Pressable>
          {role === "admin" ? <Pressable onPress={() => supabase.auth.signOut({ scope: "global" })} style={{ cursor: "pointer" } as any}><Text style={{ color: DEEP.muted, fontSize: 11 }}>{lang === "ar" ? "خروج من كل الأجهزة" : lang === "ur" ? "سب جگہ سے سائن آؤٹ" : "Sign out everywhere"}</Text></Pressable> : null}</View>
      </View>
    </View>
  );
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, flexDirection: wide ? "row" : "column" }}>
      {sidebar}
      <View style={{ flex: 1 }}>
        {(!online || pending > 0 || failed.length > 0) && (
          <SafeAreaView edges={["top"]} style={{ backgroundColor: c.warnSoft }}>
            <View style={{ padding: 10, gap: 6 }}>
              {!online && <Text style={{ color: c.warn, fontWeight: "700" }}>{lang === "ar" ? "غير متصل: الإدخالات محفوظة في الجوال" : lang === "ur" ? "آف لائن: اینٹریاں فون میں محفوظ ہیں" : "Offline: entries are kept on the phone"}</Text>}
              {pending > 0 && <Text style={{ color: c.warn }}>{pending} {lang === "ar" ? "بانتظار الرفع" : lang === "ur" ? "اپ لوڈ ہونا باقی" : "waiting to upload"}</Text>}
              {/* Same error many times → shown once with a count; Remove clears all of them. */}
              {Object.values(failed.reduce((m: Record<string, any[]>, j) => { const k = String(j.row?._error || "?"); (m[k] ||= []).push(j); return m; }, {})).map((js) => (
                <Card key={js[0].id}><T color={c.bad}>{lang === "ar" ? "لم يُحفظ" : lang === "ur" ? "محفوظ نہیں ہوا" : "Not saved"}{js.length > 1 ? ` (${js.length}×)` : ""}: {js[0].row?._error}</T><Btn title={lang === "ar" ? (js.length > 1 ? `إزالة الكل (${js.length})` : "إزالة") : lang === "ur" ? (js.length > 1 ? `سب ہٹائیں (${js.length})` : "ہٹائیں") : js.length > 1 ? `Remove all ${js.length}` : "Remove"} onPress={async () => { for (const j of js) await dropFailed(j.id); }} /></Card>))}
            </View>
          </SafeAreaView>
        )}
        {noVoice ? <SafeAreaView edges={["top"]} style={{ backgroundColor: c.warnSoft }}><Pressable onPress={() => { openVoiceSettings(); setNoVoice(false); }} style={{ padding: 12 }}><Text style={{ color: c.warn, fontWeight: "700", fontSize: 15 }}>{vlang === "ar" ? "لا يوجد صوت عربي في الهاتف. اضغط هنا ← Google ← تثبيت بيانات الصوت ← العربية." : vlang === "en" ? "This phone has no voice for English. Tap here → Google → Install voice data." : "فون میں اردو آواز نہیں ہے، اس لیے ایپ صاف نہیں بول سکتی۔ یہاں دبائیں ← Google ← Install voice data ← اردو ڈاؤن لوڈ کریں۔"}</Text></Pressable></SafeAreaView> : null}
        {newer ? <SafeAreaView edges={["top"]} style={{ backgroundColor: c.accentSoft }}><Pressable onPress={() => Linking.openURL(APK_LATEST)} style={{ padding: 12 }}><Text style={{ color: c.accent, fontWeight: "700", fontSize: 16 }}>{lang === "ar" ? "نسخة جديدة من التطبيق جاهزة. اضغط هنا للتحميل ثم التثبيت." : lang === "ur" ? "ایپ کا نیا ورژن تیار ہے۔ ڈاؤن لوڈ کے لیے یہاں دبائیں، پھر انسٹال کریں۔" : "A new version of the app is ready. Tap here to download, then install."}</Text></Pressable></SafeAreaView> : null}
        {sub && !wide && <SafeAreaView edges={["top"]}><Pressable onPress={() => setSub(null)} style={{ padding: 14, flexDirection: row }}><Text style={{ color: c.accent, fontSize: 17, fontWeight: "700" }}>‹ {lang === "ar" ? "رجوع" : lang === "ur" ? "واپس" : "Back"}</Text></Pressable></SafeAreaView>}
        {topbar}
        {/* Each page fades up as it opens. */}
        <Rise key={sub || tab} style={{ flex: 1 }}><Catch name={sub || tab} lang={lang}><Body go={(k: string) => (SUBS[k] ? setSub(k) : setTab(k))} /></Catch></Rise>
        {/* AI helper on every page (phone): knows the page, suggests the next step and what to correct. On the laptop it sits in the top bar. */}
        {!wide && <Pressable accessibilityRole="button" accessibilityLabel="AI helper" onPress={() => flows("ask", { page: sub ? (SUB_LABEL[sub] || sub) : cur.label })}
          style={{ position: "absolute", bottom: 20, [row === "row-reverse" ? "left" : "right"]: 20, height: 44, paddingHorizontal: 16, borderRadius: 22, flexDirection: "row", gap: 8, backgroundColor: c.accent, alignItems: "center", justifyContent: "center", elevation: 4, shadowColor: "#0B2A4A", shadowOpacity: 0.22, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } }}>
          <Icon name="spark" size={18} color={c.accentInk} />
        </Pressable>}
      </View>
      <Toasts />
      {!wide && <SafeAreaView edges={["bottom"]} style={{ backgroundColor: c.surface, borderTopWidth: 1, borderColor: c.line }}>
        <View style={{ flexDirection: row, justifyContent: "space-around", paddingVertical: 6 }}>
          {tabs.map((x) => {
            const on = x.key === cur.key && !sub;
            return (
              <Pressable key={x.key} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => { setSub(null); setTab(x.key); }}
                style={{ alignItems: "center", gap: 2, paddingVertical: 6, paddingHorizontal: tabs.length > 5 ? 4 : 10, borderRadius: 12, backgroundColor: on ? c.accentSoft : "transparent", minWidth: tabs.length > 5 ? 52 : 64 }}>
                <Icon name={x.icon} size={24} color={on ? c.accent : c.muted} />
                {x.key === "inbox" && inboxN ? <View style={{ position: "absolute", top: 2, right: 12, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 5, backgroundColor: DEEP.glow, alignItems: "center", justifyContent: "center" }}><Text style={{ fontSize: 11, fontWeight: "700", color: "#13202E" }}>{inboxN}</Text></View> : null}
                <Text style={{ fontSize: 12, color: on ? c.accent : c.muted, fontWeight: on ? "700" : "500" }}>{x.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </SafeAreaView>}
    </View>
  );
}

/** The one decorative element of the app: faint marble veins in the sidebar, like a slab of verde marble. */
function Veins() {
  return (
    <Svg width={232} height={900} viewBox="0 0 232 900" style={{ position: "absolute", top: 0, left: 0 }} pointerEvents="none">
      {["M-20 120 C 60 160, 90 260, 180 300 S 260 420, 210 520", "M40 -10 C 70 80, 30 170, 110 240 S 150 380, 90 470 S 60 640, 140 720",
        "M250 560 C 190 600, 160 680, 190 760 S 120 860, 60 920", "M-10 640 C 50 660, 70 720, 40 790"].map((d, i) => (
        <Path key={i} d={d} stroke="#FFFFFF" strokeOpacity={i === 1 ? 0.07 : 0.045} strokeWidth={i === 1 ? 1.4 : 1} fill="none" />))}
    </Svg>
  );
}
