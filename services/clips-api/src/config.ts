import "dotenv/config";
import { z } from "zod";

// Render/Linux diferencia maiúsculas, espaços e separadores nos nomes.
// Canonicalizamos os nomes e aceitamos aliases Twitch comuns sem expor valores.
const normalizedEntries = Object.entries(process.env).map(([key, value]) => [
  key.trim().toUpperCase().replace(/[^A-Z0-9]/g, ""),
  value
] as const);
function envValue(...names: string[]) {
  const accepted = new Set(names.map(name => name.toUpperCase().replace(/[^A-Z0-9]/g, "")));
  return normalizedEntries.find(([key, value]) => accepted.has(key) && typeof value === "string" && value.trim() !== "")?.[1];
}
const runtimeEnv = {
  ...process.env,
  TWITCH_CLIENT_ID: envValue("TWITCH_CLIENT_ID", "TWITCH_CLENT_ID", "TWITCH_CLIENTID", "TWITCH_APP_ID", "VITE_TWITCH_CLIENT_ID"),
  TWITCH_CLIENT_SECRET: envValue("TWITCH_CLIENT_SECRET", "TWITCH_CLIENTSECRET", "TWITCH_APP_SECRET"),
  TWITCH_REDIRECT_URI: envValue("TWITCH_REDIRECT_URI") ?? process.env.TWITCH_REDIRECT_URI
};

const optionalCredential = z.preprocess(
  value => typeof value === "string" && value.trim() === "" ? undefined : value,
  z.string().trim().optional()
);

const env = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default("0.0.0.0"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL é obrigatório"),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET precisa ter pelo menos 32 caracteres"),
  TOKEN_ENCRYPTION_KEY: z.string().min(32, "TOKEN_ENCRYPTION_KEY precisa ter pelo menos 32 caracteres"),
  TWITCH_CLIENT_ID: optionalCredential,
  TWITCH_CLIENT_SECRET: optionalCredential,
  TWITCH_REDIRECT_URI: z.string().trim().url().default("http://localhost:3000/auth/twitch/callback"),
  CORS_ORIGIN: z.string().default("*")
}).parse(runtimeEnv);

export const config = env;
const twitchKeys = Object.keys(process.env);
function matchedKey(...names: string[]) {
  const accepted = new Set(names.map(name => name.toUpperCase().replace(/[^A-Z0-9]/g, "")));
  return twitchKeys.find(key => accepted.has(key.trim().toUpperCase().replace(/[^A-Z0-9]/g, ""))) ?? null;
}
export const twitchConfigStatus = {
  clientIdPresent: Boolean(env.TWITCH_CLIENT_ID),
  clientSecretPresent: Boolean(env.TWITCH_CLIENT_SECRET),
  redirectUriPresent: Boolean(env.TWITCH_REDIRECT_URI),
  clientIdEnvKey: matchedKey("TWITCH_CLIENT_ID", "TWITCH_CLENT_ID", "TWITCH_CLIENTID", "TWITCH_APP_ID", "VITE_TWITCH_CLIENT_ID"),
  clientSecretEnvKey: matchedKey("TWITCH_CLIENT_SECRET", "TWITCH_CLIENTSECRET", "TWITCH_APP_SECRET")
};
export const twitchConfigured = twitchConfigStatus.clientIdPresent && twitchConfigStatus.clientSecretPresent;
