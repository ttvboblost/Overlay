// Only the public part goes into the disposable local function.
import {generateKeyPairSync} from "node:crypto";
import {readFileSync,writeFileSync} from "node:fs";
import {resolve} from "node:path";
if(resolve(".")===resolve(process.env.GITHUB_WORKSPACE||".")||process.env.RUNNER_ENVIRONMENT!=="github-hosted")throw Error("Disposable CI workspace required");
const file="supabase/functions/studio-native-handoff/index.ts";
const source=readFileSync(file,"utf8");
const {publicKey,privateKey}=generateKeyPairSync("ed25519");
const pub=publicKey.export({type:"spki",format:"der"}).toString("base64");
const variant=source.replace(/atob\("[A-Za-z0-9+/=]+"\)/,'atob("'+pub+'")');
if(variant===source)throw Error("Missing verifier");
writeFileSync(file,variant);
writeFileSync("temp-key.der",privateKey.export({type:"pkcs8",format:"der"}),{mode:0o600,flag:"wx"});
