// Production audience is unchanged; isolated QA refuses a production Cloud project.
const productionRef="wxhmdvbsktdtdtzeweru";
const productionAudience="882640420064-2fv3pckeivviq3abs1rh28ts6pu4ios2.apps.googleusercontent.com";
const legacyClipsRef="cnknqqsyqbegckdxvafy";
const chatbotRef="jdwcjxwejpopqdfxifuu";
const googleProject=value=>/^([0-9]{6,20})-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.exec(value||"")?.[1];
const host=ref=>"https://"+ref+".supabase.co";

export function resolveGoogleAudience(supabaseUrl, stageRef, stageAudience) {
  let origin;
  try {
    const url=new URL(supabaseUrl||"");
    if (url.protocol!=="https:"||url.username||url.password||url.pathname!=="/"||url.search||url.hash) return null;
    origin=url.origin;
  } catch { return null; }
  if (origin===host(productionRef))
    return stageRef||stageAudience ? null : productionAudience;
  if (!/^[a-z0-9]{20}$/.test(stageRef||"")||
      [productionRef,legacyClipsRef,chatbotRef].includes(stageRef)||origin!==host(stageRef)) return null;
  const project=googleProject(stageAudience);
  return project&&project!==googleProject(productionAudience)?stageAudience:null;
}

export function parseStagingSubjects(value) {
  const subjects=(value||"").split(",").map(x=>x.trim());
  return subjects.length<=10&&subjects.every(x=>/^\d{15,32}$/.test(x))&&new Set(subjects).size===subjects.length?new Set(subjects):null;
}
