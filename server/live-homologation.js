"use strict";

const ORIGIN = "https://bob-lost-studio-staging.onrender.com";
const PRODUCTION_GOOGLE_CLIENT = "882640420064-2fv3pckeivviq3abs1rh28ts6pu4ios2.apps.googleusercontent.com";
const RESERVED_PROJECTS = new Set(["wxhmdvbsktdtdtzeweru", "cnknqqsyqbegckdxvafy"]);

function liveHomologation(env) {
  if (env.BLS_NATIVE_LIVE_ENABLED !== "1") return null;
  const projectRef = env.STUDIO_STAGING_PROJECT_REF || "";
  const supabaseOrigin = "https://" + projectRef + ".supabase.co";
  const syncUrl = supabaseOrigin + "/functions/v1/studio-sync-v2";
  const googleClientId = env.GOOGLE_CLIENT_ID || "";
  const requireConfig = (ok, field) => {
    if (!ok) throw new Error("Homologação BOB LIVE bloqueada: confira " + field + ".");
  };
  requireConfig(env.STUDIO_STAGING === "true", "STUDIO_STAGING");
  requireConfig(env.RENDER_EXTERNAL_URL === ORIGIN, "RENDER_EXTERNAL_URL de homologação");
  requireConfig(/^[a-z]{20}$/.test(projectRef) && !RESERVED_PROJECTS.has(projectRef), "projeto Supabase exclusivo de QA");
  requireConfig(env.SUPABASE_SYNC_URL === syncUrl, "SUPABASE_SYNC_URL (studio-sync-v2 do projeto de QA)");
  requireConfig(env.GOOGLE_REDIRECT_URI === ORIGIN + "/auth/google/callback", "GOOGLE_REDIRECT_URI de QA");
  requireConfig(/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(googleClientId) &&
    googleClientId !== PRODUCTION_GOOGLE_CLIENT && env.GOOGLE_CLIENT_SECRET, "credenciais Google OAuth exclusivas de QA");
  requireConfig(typeof env.SESSION_SECRET === "string" && env.SESSION_SECRET.length >= 32, "SESSION_SECRET exclusivo de QA");
  // QA uses one instance and the short-lived native handoff in memory. The
  // remote store configured for ordinary Studio must never serve this build.
  requireConfig(!env.STUDIO_HANDOFF_SIGNING_KEY, "ausência da chave do handoff remoto");
  requireConfig(!env.BOB_LOST_CLIPS_API_KEY, "ausência da chave Clips de produção");
  return { origin: ORIGIN, projectRef, googleClientId, syncUrl, callbackScheme:"com.boblost.studio.homolog" };
}

async function verifyLiveHomologation(config, sync) {
  const p = await sync({ action: "deployment-profile" });
  if (p?.profile !== "bob-live-qa-v1" || p.projectRef !== config.projectRef || p.googleClientId !== config.googleClientId)
    throw new Error("O Edge de homologação não confirmou o projeto e o login de QA.");
}

module.exports = { liveHomologation, verifyLiveHomologation };
