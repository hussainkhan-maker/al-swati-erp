import { StatusBar } from "expo-status-bar";
import React, { useEffect, useState } from "react";
import { ActivityIndicator, Platform, View } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { FlowProvider } from "./components/Flows";
import { DataProvider, Profile } from "./lib/data";
import { catchAppErrors } from "./lib/errors";
import { supabase } from "./lib/supabase";
import Login, { SetPassword } from "./screens/Login";
import PublicBlog from "./screens/PublicBlog";
import Shell from "./screens/Shell";

catchAppErrors(); // any error the screens do not catch is written down for the Fixer

// The public blog (…/blog/) is open to everyone, without signing in.
const isBlog = Platform.OS === "web" && typeof location !== "undefined" && /\/blog(\/|$)/.test(location.pathname);

export default function App() {
  if (isBlog) return <SafeAreaProvider><PublicBlog /></SafeAreaProvider>;
  return <Main />;
}

function Main() {
  const [ready, setReady] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [problem, setProblem] = useState("");
  const [mustSet, setMustSet] = useState(false);

  const load = async (uid?: string) => {
    if (!uid) { setProfile(null); setReady(true); return; }
    const { data, error } = await supabase.from("profiles").select("*").eq("id", uid).single();
    if (error || !data) setProblem("This account has no role yet. Ask Super-Admin to add you.");
    else if (!data.active) setProblem("This account is switched off. Ask Super-Admin.");
    else { setProblem(""); setProfile(data as Profile); if ((data as any).must_change) setMustSet(true); }
    setReady(true);
  };
  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      // The owner, Abu and supervisors stay signed in until they sign out themselves (the owner's choice, 1 Dec 2026): the
      // phone's own PIN or fingerprint opens the app. (The server says who that is; for them, opening the app counts as
      // being signed in.) Anyone else signs in again after 7 days, and the database and the AI refuse older sign-ins anyway.
      let stays = false;
      if (data.session) { try { const { data: ok } = await supabase.rpc("touch_sign_in"); stays = ok === true; } catch { /* offline: decided below */ } }
      const at = Date.parse(data.session?.user.last_sign_in_at || "");
      if (data.session && !stays && at && at < Date.now() - 7 * 864e5) {
        const { data: pr } = await supabase.from("profiles").select("role").eq("id", data.session.user.id).maybeSingle();
        if (!pr || !["admin", "abu", "supervisor"].includes((pr as any).role)) { setProblem("For safety, please sign in again (every 7 days)."); supabase.auth.signOut({ scope: "local" }); return; }
      }
      setMustSet(!!data.session?.user.user_metadata?.temp_password); load(data.session?.user.id);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => { setMustSet(!!s?.user.user_metadata?.temp_password); load(s?.user.id); });
    // A laptop left open for days: the sign-in is kept fresh, so the AI never asks to sign in again.
    const keep = setInterval(() => { supabase.rpc("touch_sign_in").then(() => {}, () => {}); }, 6 * 3600e3);
    return () => { sub.subscription.unsubscribe(); clearInterval(keep); };
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style="auto" />
      {!ready ? <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><ActivityIndicator size="large" /></View>
        : profile && mustSet ? <SetPassword onDone={() => setMustSet(false)} />
        : profile ? <DataProvider profile={profile}><FlowProvider><Shell /></FlowProvider></DataProvider>
        : <Login problem={problem} />}
    </SafeAreaProvider>
  );
}
