"use strict";

const {temporaryLoginConfig}=require("./live-qa-login");
const TEMP_ORIGIN="https://bob-lost-live-qa.onrender.com";
const TEMP_PROJECT="diejuktnumtvibcqgwsj";
const ORIGIN = "https://bob-lost-studio-staging.onrender.com";
const PRODUCTION_GOOGLE_CLIENT = "882640420064-2fv3pckeivviq3abs1rh28ts6pu4ios2.apps.googleusercontent.com";
const RESERVED_PROJECTS = new Set(["wxhmdvbsktdtdtzeweru", "cnknqqsyqbegckdxvafy"]);

function liveHomologation(env) {
  if (env.BLS_NATIVE_LIVE_ENABLED !== "1") return null;
  if(env.BLS_QA_AUTH_MODE && env.BLS_QA_AUTH_MODE!=="temporary")throw new Error("Modo de homologação inválido");
  const isTemporary=env.BLS_QA_AUTH_MODE==="temporary";
  const origin=isTemporary?TEMP_ORIGIN:ORIGIN;
  const projectRef = env.STUDIO_STAGING_PROJECT_REF || "";
  const supabaseOrigin = "https://" + projectRef + ".supabase.co";
  const syncUrl = supabaseOrigin + "/functions/v1/studio-sync-v2";
  const googleClientId = env.GOOGLE_CLIENT_ID || "";
  const requireConfig = (ok, field) => {
    if (!ok) throw new Error("Homologação BOB LIVE bloqueada: confira " + field + ".");
  };
  requireConfig(env.STUDIO_STAGING === "true", "STUDIO_STAGING");
  requireConfig(env.RENDER_EXTERNAL_URL === origin, "RENDER_EXTERNAL_URL de homologação");
  requireConfig(/^[a-z]{20}$/.test(projectRef) && !RESERVED_PROJECTS.has(projectRef), "projeto Supabase exclusivo de QA");
  requireConfig(env.SUPABASE_SYNC_URL === syncUrl, "SUPABASE_SYNC_URL (studio-sync-v2 do projeto de QA)");
  requireConfig(!isTemporary || projectRef === TEMP_PROJECT, "projeto temporário de QA");
  if(isTemporary)requireConfig(!env.GOOGLE_REDIRECT_URI && !env.GOOGLE_CLIENT_ID && !env.GOOGLE_CLIENT_SECRET, "ausência de credenciais Google");
  if(!isTemporary)requireConfig(env.GOOGLE_REDIRECT_URI === ORIGIN + "/auth/google/callback", "GOOGLE_REDIRECT_URI de QA");
  if(!isTemporary)requireConfig(/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(googleClientId) &&
    googleClientId !== PRODUCTION_GOOGLE_CLIENT && env.GOOGLE_CLIENT_SECRET, "credenciais Google OAuth exclusivas de QA");
  requireConfig(typeof env.SESSION_SECRET === "string" && env.SESSION_SECRET.length >= 32, "SESSION_SECRET exclusivo de QA");
  // QA uses one instance and the short-lived native handoff in memory. The
  // remote store configured for ordinary Studio must never serve this build.
  requireConfig(!env.STUDIO_HANDOFF_SIGNING_KEY, "ausência da chave do handoff remoto");
  requireConfig(!env.BOB_LOST_CLIPS_API_KEY, "ausência da chave Clips de produção");
  return { origin, projectRef, googleClientId, syncUrl, temporary:isTemporary?temporaryLoginConfig(env):null, callbackScheme:"com.boblost.studio.homolog" };
}

async function verifyLiveHomologation(config, sync) {
  const p = await sync({ action: "deployment-profile" });
  const profile=config.temporary?"bob-live-temporary-v1":"bob-live-qa-v1";
  const binding=config.temporary?p?.verifier===config.temporary.verifier:p?.googleClientId===config.googleClientId;
  if (p?.profile !== profile || p.projectRef !== config.projectRef || !binding)
    throw new Error("O Edge de homologação não confirmou o projeto e o login de QA.");
}

module.exports = { liveHomologation, verifyLiveHomologation };
