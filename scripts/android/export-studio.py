"""Export the Gradle project after cap sync, including the referenced Capacitor Android modules."""
from pathlib import Path
import re
import json
import subprocess
from zipfile import ZipFile, ZIP_DEFLATED

root = Path.cwd()
android = Path("android")
settings = (android / "capacitor.settings.gradle").read_text()
modules = [Path(p) for p in re.findall(r"['\"]\.\./(node_modules/@capacitor/[\w-]+/(?:android|capacitor))['\"]", settings)]
if not modules or len(modules) != settings.count("../node_modules/"):
    raise RuntimeError("Unexpected Capacitor project layout")
required = [android / f for f in ("gradlew", "gradle/wrapper/gradle-wrapper.jar", "app/src/main/assets/capacitor.config.json",
    "app/src/main/assets/public/index.html", "capacitor-cordova-android-plugins/build.gradle")]
required.extend(m / "build.gradle" for m in modules)
for file in required:
    if not file.is_file():
        raise RuntimeError(f"Missing {file}")
gradle = (android / "app/build.gradle").read_text()
codes = re.findall(r"(?m)^\s*versionCode\s+(\d+)\s*$", gradle)
names = re.findall(r'(?m)^\s*versionName\s+"([^"\r\n]+)"\s*$', gradle)
if len(codes) != 1 or len(names) != 1 or not 1 <= int(codes[0]) <= 2100000000:
    raise RuntimeError("Invalid Android version metadata")
try:
    commit = subprocess.check_output(["git", "rev-parse", "HEAD"], stderr=subprocess.DEVNULL, text=True).strip()
except (OSError, subprocess.CalledProcessError):
    commit = None
if commit and not re.fullmatch(r"[0-9a-f]{40}", commit):
    raise RuntimeError("Invalid Git source commit")
build_info = {"applicationId": "com.boblost.studio", "versionCode": int(codes[0]),
              "versionName": names[0], "sourceCommit": commit,
              "distribution": "source-only; sign locally in Android Studio"}
skip = {".git", ".gradle", ".idea", "build", "local.properties", "google-services.json", ".cxx"}
with ZipFile("BobLostStudio-AndroidStudio.zip","w",ZIP_DEFLATED) as out:
    out.writestr("build-info.json", json.dumps(build_info, indent=2) + "\n")
    out.writestr("LEIA-ME.txt", "Extraia tudo e abra a pasta android pelo Android Studio. Mantenha node_modules ao lado dela. Use JDK 21 e SDK 36. A primeira sincronização Gradle requer internet. O Studio usa o servidor de produção. Nenhuma chave de assinatura está incluída.\n"
                 f"Projeto: {names[0]} (build {codes[0]}). Commit fonte: {commit or 'não disponível'}.\n"
                 "Não instale o APK debug por cima da versão oficial. Compare o build instalado e o certificado original; aumente o versionCode se necessário. Use Generate Signed Bundle / APK com a chave original. Nunca desinstale para contornar assinatura ou versão. A verificação em validacao/verify-update.py não instala nada.\n")
    for folder in [android,*modules]:
        for f in sorted(folder.rglob("*")):
            if not f.is_file() or skip.intersection(f.parts) or f.name.lower().startswith(".env"):
                continue
            if f.name.lower() in {"key.properties","keystore.properties","signing.properties","release.properties","local.properties","google-services.json"}:
                continue
            if f.is_symlink() or not f.resolve().is_relative_to(root) or f.suffix.lower() in {".p12",".pfx",".jks",".keystore",".pem",".key",".pk8",".pkcs12"}:
                raise RuntimeError(f"Unexpected file in Android project: {f}")
            if f.suffix.lower() in {".properties", ".gradle", ".kts"}:
                if re.search(r"(?im)^\s*(?:[\w.-]*[._-])?(?:storePassword|keyPassword|store_password|key_password|signingPassword)\s*(?:[=:]|[ \t])", f.read_text(errors="replace")):
                    raise RuntimeError(f"Signing configuration must stay outside the exported project: {f.name}")
            out.write(f)
    for module in modules:
        for notice in module.parent.glob("LICENSE*"):
            if notice.is_file() and not notice.is_symlink():
                out.write(notice)

    for tool in ("device-check.py", "check-packages.py", "verify-update.py", "VALIDACAO.md"):
        out.write(Path(__file__).with_name(tool), "validacao/" + tool)
