"""Export the Gradle project after cap sync, including the referenced Capacitor Android modules."""
from pathlib import Path
import re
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
skip = {".git", ".gradle", ".idea", "build", "local.properties", "google-services.json", ".cxx"}
with ZipFile("BobLostStudio-AndroidStudio.zip","w",ZIP_DEFLATED) as out:
    out.writestr("LEIA-ME.txt", "Extraia tudo e abra a pasta android pelo Android Studio. Mantenha node_modules ao lado dela. Use JDK 21 e SDK 36. A primeira sincronização Gradle requer internet. O Studio usa o servidor de produção. Nenhuma chave de assinatura está incluída.\n")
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

    for tool in ("device-check.py", "check-packages.py", "VALIDACAO.md"):
        out.write(Path(__file__).with_name(tool), "validacao/" + tool)
