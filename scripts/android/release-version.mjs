// Only version metadata is written to the project. Signing stays in Android Studio.
export function configureVersion(gradle,env){
 const code=env.BLS_VERSION_CODE;
 const name=env.BLS_VERSION_NAME;
 const previous=env.BLS_PREVIOUS_VERSION_CODE;
 if([code,name,previous].every(x=>x===undefined))return gradle;
 const validCode=s=>typeof s==="string"&&/^[1-9][0-9]{0,9}$/.test(s)&&Number(s)<=2100000000;
 if(!validCode(code)||typeof name!=="string"||!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(name)||name.length>64){
  throw new Error("Defina BLS_VERSION_CODE inteiro positivo e BLS_VERSION_NAME no formato 1.0.0.");
 }
 if(previous!==undefined&&(!validCode(previous)||Number(code)<=Number(previous))){
  throw new Error("O código de versão deve superar a versão já distribuída.");
 }
 if(!/applicationId\s+"com\.boblost\.studio"/.test(gradle))throw new Error("Identidade do Studio inesperada.");
 const versionCode=/^([ \t]*)versionCode\s+\d+[ \t]*$/gm;
 const versionName=/^([ \t]*)versionName\s+"[^"\r\n]+"[ \t]*$/gm;
 if(gradle.match(versionCode)?.length!==1||gradle.match(versionName)?.length!==1)throw new Error("Estrutura de versão do Gradle inesperada.");
 return gradle.replace(versionCode,(_,indent)=>indent+"versionCode "+code)
              .replace(versionName,(_,indent)=>indent+'versionName "'+name+'"');
}
