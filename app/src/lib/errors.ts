// App errors are written down by themselves (owner, 12 Dec 2026: "errors khatam kar sake khud ba khud"): a screen that
// crashes, a script error or a failed promise anywhere in the app becomes one short note (agent_inbox, kind 'debug',
// area 'app'). The Watchdog groups these notes every 2 hours and gives repeated ones to the Fixer, who repairs the code.
// Each different error is sent once per app session, at most 12 a session, so a loop can never flood the table.
import { Platform } from "react-native";
import { supabase } from "./supabase";

const seen = new Set<string>();
let sent = 0, screen = "", role = "";
export const setErrorContext = (s: string, r?: string) => { screen = s; if (r) role = r; };

export function reportError(where: string, e: unknown) {
  try {
    const err = e as any, msg = String(err?.message || err?.reason?.message || err || "unknown error").slice(0, 300);
    // Not app faults: the phone being offline, or the person closing a picker.
    if (/network request failed|failed to fetch|load failed|aborted|cancel/i.test(msg)) return;
    const key = where + "|" + msg.slice(0, 120);
    if (seen.has(key) || sent >= 12) return;
    seen.add(key); sent++;
    const stack = String(err?.stack || err?.reason?.stack || "").split("\n").slice(0, 6).join("\n").slice(0, 900);
    supabase.from("agent_inbox").insert({
      source: "app", kind: "debug", area: "app", status: "done",
      title: `App error (${screen || "?"}): ${msg.slice(0, 120)}`,
      body: JSON.stringify({ where, screen, role, msg, stack, platform: Platform.OS, url: typeof location !== "undefined" ? location.pathname : "",
        agent: typeof navigator !== "undefined" ? String(navigator.userAgent || "").slice(0, 160) : "" }),
    }).then(() => {}, () => {});
  } catch { /* reporting must never break the app */ }
}

let on = false;
/** Once, at start: catch what no screen catches. */
export function catchAppErrors() {
  if (on) return; on = true;
  try {
    if (Platform.OS === "web" && typeof window !== "undefined") {
      window.addEventListener("error", (ev: any) => reportError("window", ev?.error || ev?.message));
      window.addEventListener("unhandledrejection", (ev: any) => reportError("promise", ev?.reason));
    } else {
      const EU = (globalThis as any).ErrorUtils;
      const prev = EU?.getGlobalHandler?.();
      EU?.setGlobalHandler?.((e: any, fatal: boolean) => { reportError(fatal ? "fatal" : "global", e); prev?.(e, fatal); });
    }
  } catch { /* never block the start */ }
}
