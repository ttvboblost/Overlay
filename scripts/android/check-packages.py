"""Compare the three CI archives without unpacking them or loading a signing key."""
import argparse
import hashlib
import json
from html.parser import HTMLParser
from pathlib import Path
from zipfile import ZipFile

PROFILES = {
    "studio": ("com.boblost.studio", "bob-lost-studio.onrender.com"),
    "live-homologation": ("com.boblost.studio.homolog", "bob-lost-studio-staging.onrender.com"),
}

class OfflineRetry(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag == "a" and attributes.get("id") == "retry":
            self.links.append(attributes.get("href"))

def inventory(path, prefix, profile):
    app_id, host = PROFILES[profile]
    with ZipFile(path) as archive:
        names = archive.namelist()
        if len(set(names)) != len(names) or archive.testzip():
            raise ValueError(f"Arquivo inválido ou com entradas repetidas em {path.name}")
        config = json.loads(archive.read(prefix + "capacitor.config.json"))
        server = config["server"]
        if (config["appId"] != app_id or server["cleartext"] is not False or
                server["url"] != f"https://{host}/?bls_native=1"):
            raise ValueError("Identidade ou servidor inesperado")
        if profile == "live-homologation" and (
                server.get("allowNavigation") != [host] or
                config.get("android", {}).get("allowMixedContent") is not False):
            raise ValueError("Navegação de homologação não está isolada")
        files = {name[len(prefix):]: hashlib.sha256(archive.read(name)).hexdigest()
                 for name in names if name.startswith(prefix + "public/") and not name.endswith("/")}
        if not {"public/index.html", "public/studio-app.js", "public/android-offline.html"} <= files.keys():
            raise ValueError("Aplicativo incompleto")
        if profile == "live-homologation":
            retry = OfflineRetry()
            retry.feed(archive.read(prefix + "public/android-offline.html").decode("utf-8"))
            if retry.links != [server["url"]]:
                raise ValueError("Tela offline da homologação aponta para outro servidor")
        return config, files

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for item in ("project", "apk", "aab"):
        parser.add_argument(item, type=Path)
    parser.add_argument("--profile", choices=PROFILES, default="studio")
    args = parser.parse_args()
    config, files = inventory(args.project, "android/app/src/main/assets/", args.profile)
    for path, prefix in [(args.apk, "assets/"), (args.aab, "base/assets/")]:
        current, other = inventory(path, prefix, args.profile)
        if config != current or files != other:
            raise ValueError(f"Conteúdo web ou configuração divergente em {path.name}")
    print(f"{len(files)} arquivos web e configuração idênticos nos três pacotes.")
    for path in (args.project, args.apk, args.aab):
        print(hashlib.sha256(path.read_bytes()).hexdigest(), path.name)

if __name__ == "__main__":
    main()
