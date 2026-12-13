// Edge Function "video-cover": the cover pictures (YouTube thumbnails) of the autopilot videos, and short links to approved videos.
//  • "cover_url" (only a run of the "Video" workflow of this repository, signed by GitHub): an upload address for videos/<id>.jpg,
//    the cover the workflow renders next to each MP4 (video/render.py --thumb: the opening question over the clearest drawing).
//  • "thumbs" (public, from the autopilot every 30 minutes): an approved video that is on YouTube and has a cover gets it as its
//    thumbnail. YouTube allows custom thumbnails only on a channel verified by phone, so a refusal is tried again once a day
//    (14 days at most). Covers made by hand for older videos live on the website: images/video-covers/<id>.jpg.
//  • "cover_claim" / "cover_done" (only the "Video" workflow): a video already on YouTube whose cover is not in storage (the bucket
//    refused JPEGs until 9 Dec 2026) has its cover drawn again from its plan, once; "thumbs" then sets it on YouTube.
//  • "share" (public): a 3-hour link to an approved video (scheduled or posted) and its cover, for posting it on TikTok or Instagram.
// Nothing here makes a video public: YouTube still waits for the owner's Approve in Growth → Videos.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { createRemoteJWKSet, jwtVerify } from "npm:jose@5.9.6";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-github-oidc" };
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const REPO = "hussainkhan-maker/al-swati-erp", AUDIENCE = "al-swati-video";
const GH_JWKS = createRemoteJWKSet(new URL("https://token.actions.githubusercontent.com/.well-known/jwks"));
// The same Google sign-in client as the "video" function; the secret lives only in the server's secrets.
const G_CLIENT = Deno.env.get("GOOGLE_OAUTH_CLIENT_ID") ?? "479124517333-jc3h1mj0gr1hstpkf8aorg2jof0efa04.apps.googleusercontent.com";
const G_SECRET = Deno.env.get("GOOGLE_OAUTH_SECRET") ?? "";
const APPROVED = ["scheduled", "posted"], REMAKING = "cover being made", MAX_TRIES = 14, SITE_COVERS = "https://al-swaticontracting.com/images/video-covers/";

/** Only a run of .github/workflows/video.yml on main of this repository: GitHub signs a token for each run. */
async function isWorker(req: Request) {
  const tok = req.headers.get("x-github-oidc") || "";
  if (!tok) return false;
  try {
    const { payload: p } = await jwtVerify(tok, GH_JWKS, { issuer: "https://token.actions.githubusercontent.com", audience: AUDIENCE });
    return p.repository === REPO && p.ref === "refs/heads/main" && String(p.job_workflow_ref || p.workflow_ref || "").startsWith(REPO + "/.github/workflows/video.yml@");
  } catch { return false; }
}

async function ytToken() {
  const { data: L } = await db.from("youtube_link").select("refresh_token").eq("id", 1).maybeSingle();
  if (!L?.refresh_token || !G_SECRET) throw new Error("YouTube is not connected");
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: G_CLIENT, client_secret: G_SECRET, grant_type: "refresh_token", refresh_token: L.refresh_token }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error("Google sign-in " + r.status);
  return j.access_token as string;
}

/** The cover: the one the workflow rendered (storage), else one made by hand on the website. */
async function cover(id: string): Promise<Blob | null> {
  const { data } = await db.storage.from("videos").download(`${id}.jpg`);
  if (data) return data;
  const r = await fetch(SITE_COVERS + id + ".jpg").catch(() => null);
  return r?.ok && (r.headers.get("content-type") || "").startsWith("image/jpeg") ? await r.blob() : null;
}

async function thumbs() {
  const now = new Date().toISOString();
  const { data: rows } = await db.from("video_ideas").select("id, youtube_id, thumb_tries").in("status", APPROVED).not("youtube_id", "is", null)
    .is("thumb_at", null).lt("thumb_tries", MAX_TRIES).or(`thumb_next.is.null,thumb_next.lt.${now}`).order("approved_at", { ascending: false }).limit(4);
  const out: string[] = [];
  let token = "";
  for (const v of rows || []) {
    const blob = await cover(v.id);
    if (!blob) { await db.from("video_ideas").update({ thumb_tries: MAX_TRIES, thumb_error: "no cover picture" }).eq("id", v.id); out.push("no cover " + v.id); continue; }
    try {
      token = token || await ytToken();
      const r = await fetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(v.youtube_id)}&uploadType=media`, {
        method: "POST", headers: { authorization: "Bearer " + token, "content-type": "image/jpeg" }, body: blob });
      if (!r.ok) throw new Error("YouTube " + r.status + ": " + (await r.text()).slice(0, 200));
      await db.from("video_ideas").update({ thumb_at: new Date().toISOString(), thumb_error: null }).eq("id", v.id); out.push("set " + v.id);
    } catch (e) {
      await db.from("video_ideas").update({ thumb_tries: (v.thumb_tries || 0) + 1, thumb_error: String((e as Error).message).slice(0, 300),
        thumb_next: new Date(Date.now() + 20 * 3600e3).toISOString() }).eq("id", v.id);
      out.push("failed " + v.id);
    }
  }
  return { ok: true, done: out };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const json = (b: unknown, st = 200) => new Response(JSON.stringify(b), { status: st, headers: { ...cors, "content-type": "application/json" } });
  try {
    const p = await req.json().catch(() => ({}));
    const id = String(p.id || "");
    if (p.action === "thumbs") return json(await thumbs());
    if (p.action === "share") {
      const { data: v } = await db.from("video_ideas").select("id, status, video_path").eq("id", id).maybeSingle();
      if (!v?.video_path || !APPROVED.includes(v.status)) return json({ error: "not an approved video" }, 404);
      const { data, error } = await db.storage.from("videos").createSignedUrl(v.video_path, 3 * 3600);
      if (error) throw new Error(error.message);
      const { data: c } = await db.storage.from("videos").createSignedUrl(`${v.id}.jpg`, 3 * 3600);
      return json({ url: data.signedUrl, cover: c?.signedUrl || null });
    }
    if (p.action === "cover_claim") {   // videos on YouTube without a cover in storage: the workflow draws the cover again, once
      if (!(await isWorker(req))) return json({ error: "Only the Video workflow of " + REPO }, 403);
      // pick 4 first, then claim only those, so a fifth video is never left "being made" for ever
      const { data: pick, error: pe } = await db.from("video_ideas").select("id").in("status", APPROVED).not("youtube_id", "is", null)
        .is("thumb_at", null).eq("thumb_error", "no cover picture").not("plan", "is", null).order("updated_at").limit(4);
      if (pe) throw new Error(pe.message);
      const ids = (pick || []).map((r: any) => r.id);
      if (!ids.length) return json({ covers: [] });
      const { data: rows, error: ue } = await db.from("video_ideas").update({ thumb_error: REMAKING }).in("id", ids)
        .eq("thumb_error", "no cover picture").select("id, plan");
      if (ue) throw new Error(ue.message);
      return json({ covers: rows || [] });
    }
    if (p.action === "cover_done") {   // drawn and uploaded: "thumbs" sets it on YouTube on its next round; a failure is not tried again
      if (!(await isWorker(req))) return json({ error: "Only the Video workflow of " + REPO }, 403);
      const { error } = await db.from("video_ideas").update(p.ok ? { thumb_tries: 0, thumb_error: null, thumb_next: null } : { thumb_error: "cover could not be made" })
        .eq("id", id).eq("thumb_error", REMAKING);
      if (error) throw new Error(error.message);
      return json({ ok: true });
    }
    if (p.action === "cover_url") {
      if (!(await isWorker(req))) return json({ error: "Only the Video workflow of " + REPO }, 403);
      const { data: v } = await db.from("video_ideas").select("id, status, thumb_error").eq("id", id).maybeSingle();
      if (!v || (v.status !== "rendering" && v.thumb_error !== REMAKING)) return json({ error: "not rendering" }, 409);
      const { data, error } = await db.storage.from("videos").createSignedUploadUrl(`${v.id}.jpg`, { upsert: true });
      if (error) throw new Error(error.message);
      return json({ url: data.signedUrl });
    }
    return json({ error: "unknown action" }, 400);
  } catch (e) {
    return json({ error: String((e as Error).message).slice(0, 300) }, 500);
  }
});
