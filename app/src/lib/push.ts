// Phone notifications (web push). The owner turns them on once on each phone or laptop (Approvals > "Turn on
// notifications"); after that every approval that starts waiting arrives as a notification, and tapping it opens Approvals.
// On an iPhone this works for the app opened from the Home Screen (Safari: Share > Add to Home Screen), iOS 16.4 or newer.
// The server side is the "push" edge function; each device is one row in push_subscriptions, visible only to its owner.
import { Platform } from "react-native";
import { supabase } from "./supabase";

const BASE = "/al-swati-erp/";
const w: any = globalThis as any;
export type PushState = "unsupported" | "home-screen" | "blocked" | "off" | "on";

export const isIPhone = () => /iPhone|iPad|iPod/.test(w.navigator?.userAgent || "") || (w.navigator?.platform === "MacIntel" && w.navigator?.maxTouchPoints > 1);
const fromHomeScreen = () => w.navigator?.standalone === true || !!w.matchMedia?.("(display-mode: standalone)")?.matches;
const canPush = () => Platform.OS === "web" && !!w.navigator?.serviceWorker && !!w.PushManager && !!w.Notification;

/** Registers the notification worker (does nothing in the phone app built for Android, or in a browser without it). */
export function registerWorker() {
  if (Platform.OS !== "web" || !w.navigator?.serviceWorker) return;
  w.navigator.serviceWorker.register(BASE + "sw.js", { scope: BASE }).catch(() => {});
}

export async function pushState(): Promise<PushState> {
  if (Platform.OS !== "web") return "unsupported";
  if (isIPhone() && !fromHomeScreen()) return "home-screen";
  if (!canPush()) return isIPhone() ? "home-screen" : "unsupported";
  if (w.Notification.permission === "denied") return "blocked";
  try {
    const reg = await w.navigator.serviceWorker.getRegistration(BASE);
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    return sub && w.Notification.permission === "granted" ? "on" : "off";
  } catch { return "off"; }
}

const toKey = (s: string) => { s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); };
const save = async (sub: any) => {
  const j = sub.toJSON();
  const { error } = await supabase.from("push_subscriptions").upsert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, ua: String(w.navigator?.userAgent || "").slice(0, 200) }, { onConflict: "endpoint" });
  if (error) throw new Error(error.message);
};

/** Must run straight from a tap (the phone asks "Allow notifications?"). Ends with one test notification. */
export async function turnOnPush(): Promise<PushState> {
  if (!canPush()) return isIPhone() ? "home-screen" : "unsupported";
  const perm = await w.Notification.requestPermission();
  if (perm !== "granted") return perm === "denied" ? "blocked" : "off";
  const reg = await w.navigator.serviceWorker.register(BASE + "sw.js", { scope: BASE });
  await w.navigator.serviceWorker.ready;
  const { data, error } = await supabase.functions.invoke("push", { body: { action: "key" } });
  if (error || !(data as any)?.key) throw new Error("The server did not answer. Try again in a minute.");
  const key = (data as any).key as string;
  let sub = await reg.pushManager.getSubscription();
  // a subscription made with another key cannot receive our messages: replace it
  const old = sub?.options?.applicationServerKey ? btoa(String.fromCharCode(...new Uint8Array(sub.options.applicationServerKey))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") : key;
  if (sub && old !== key) { await sub.unsubscribe().catch(() => {}); sub = null; }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(key) });
  await save(sub);
  await supabase.functions.invoke("push", { body: { action: "test" } }).catch(() => {});
  return "on";
}

/** One more test notification to this person's devices. */
export async function testPush() {
  const { data, error } = await supabase.functions.invoke("push", { body: { action: "test" } });
  if (error) throw new Error(error.message);
  return data as { phones: number; sent: string[] };
}

export async function turnOffPush(): Promise<PushState> {
  try {
    const reg = await w.navigator.serviceWorker.getRegistration(BASE);
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub) { await supabase.from("push_subscriptions").delete().eq("endpoint", sub.endpoint); await sub.unsubscribe(); }
  } catch { /* already off */ }
  return "off";
}

/** Tapping a notification while the app is open: the worker names the page to show. */
export function onPushOpen(go: (key: string, id: string) => void) {
  if (Platform.OS !== "web" || !w.navigator?.serviceWorker) return () => {};
  const h = (e: any) => { if (e?.data?.go) go(e.data.go, String(e.data.id || "")); };
  w.navigator.serviceWorker.addEventListener("message", h);
  return () => w.navigator.serviceWorker.removeEventListener("message", h);
}

/** The approval whose notification was tapped: Approvals shows it first, open, with its buttons. */
let focusId = "";
const focusSubs = new Set<(id: string) => void>();
export function setFocus(id: string) { focusId = id; focusSubs.forEach((f) => f(id)); }
export function getFocus() { return focusId; }
export function onFocus(f: (id: string) => void) { focusSubs.add(f); return () => { focusSubs.delete(f); }; }

/** One item to open when its screen opens, chosen from an Approvals card ("quote" or "sheet"). Read once. */
let target: { kind: string; id: string } | null = null;
export function setTarget(kind: string, id: string) { target = { kind, id }; }
export function takeTarget(kind: string) { if (target?.kind !== kind) return ""; const id = target.id; target = null; return id; }

/** The number on the app's Home Screen icon: approvals waiting. */
export function setIconNumber(n: number) {
  if (Platform.OS !== "web") return;
  try { n > 0 ? w.navigator?.setAppBadge?.(n) : w.navigator?.clearAppBadge?.(); } catch { /* not supported */ }
}
