import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const FILE_NAME = "BOB-LOST-STUDIO.apk";

export function verifyApkDownload(headers, prefix) {
  const blocks = String(headers).split(/\r?\n\r?\n/).filter(block => /^HTTP\/\S+\s+\d{3}\b/i.test(block));
  const last = (blocks.at(-1) || "").split(/\r?\n/);
  if (!/^HTTP\/\S+\s+200\b/i.test(last.shift() || "")) throw Error("O download público não retornou HTTP 200.");
  const fields = new Map();
  for (const line of last) {
    const colon = line.indexOf(":");
    if (colon < 1) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    if (["content-type", "content-disposition"].includes(name) && fields.has(name))
      throw Error("Cabeçalhos de download ambíguos.");
    fields.set(name, line.slice(colon + 1).trim());
  }
  const mime = (fields.get("content-type") || "").split(";", 1)[0].trim().toLowerCase();
  if (!["application/vnd.android.package-archive", "application/octet-stream"].includes(mime))
    throw Error("O arquivo público não tem um Content-Type de APK ou binário.");
  // GitHub Releases may use octet-stream. Demand an explicit attachment filename then.
  const disposition = fields.get("content-disposition") || "";
  const filename = /(?:^|;)\s*filename\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(disposition);
  const extended = /(?:^|;)\s*filename\*\s*=\s*UTF-8'[^']*'([^;\s]+)/i.exec(disposition);
  const resolvedName = extended ? decodeURIComponent(extended[1]) : filename?.[1] || filename?.[2];
  if ((disposition || mime === "application/octet-stream") &&
      (!/^attachment(?:\s*;|$)/i.test(disposition) || resolvedName !== FILE_NAME))
    throw Error("Content-Disposition deve baixar BOB-LOST-STUDIO.apk, não um ZIP.");
  if (!Buffer.isBuffer(prefix) || !prefix.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04])))
    throw Error("A resposta não tem o formato binário esperado.");
  return mime;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [headers, apk] = process.argv.slice(2);
    console.log("Entrega HTTP validada: " + verifyApkDownload(readFileSync(headers, "utf8"), readFileSync(apk)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
