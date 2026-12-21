// Ordinary Studio retains its existing OAuth audience. QA never falls back to it.
export const PRODUCTION_GOOGLE_AUDIENCE = "882640420064-2fv3pckeivviq3abs1rh28ts6pu4ios2.apps.googleusercontent.com";
const RESERVED_PROJECTS = new Set(["wxhmdvbsktdtdtzeweru", "cnknqqsyqbegckdxvafy"]);

export function edgeDeploymentProfile(get, supabaseUrl) {
  const projectRef = get("BOB_LIVE_QA_PROJECT_REF");
  const googleClientId = get("BOB_LIVE_QA_GOOGLE_CLIENT_ID");
  const rawEmails = get("BOB_LIVE_QA_TEST_EMAILS");
  if (projectRef === undefined && googleClientId === undefined && rawEmails === undefined) return null;
  const emails = (rawEmails || "").split(",").map(s => s.trim().toLowerCase());
  if (!/^[a-z]{20}$/.test(projectRef || "") || RESERVED_PROJECTS.has(projectRef) ||
      supabaseUrl !== "https://" + projectRef + ".supabase.co" ||
      !/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(googleClientId || "") ||
      googleClientId === PRODUCTION_GOOGLE_AUDIENCE ||
      emails.length > 10 || !emails.every(email => /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(email)))
    throw new Error("Invalid native-live QA Edge deployment");
  return { projectRef, googleClientId, permits: (email) => emails.includes(email) };
}
