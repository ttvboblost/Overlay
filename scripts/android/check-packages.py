"""Compare the three CI archives without unpacking them or loading a signing key."""
import argparse
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile

def inventory(path, prefix):
    with ZipFile(path) as archive:
        names = archive.namelist()
        if len(set(names)) != len(names) or archive.testzip():
            raise ValueError(f"Arquivo inválido ou com entradas repetidas em {path.name}")
        config = json.loads(archive.read(prefix + "capacitor.config.json"))
        server = config["server"]
        if (config["appId"] != "com.boblost.studio" or server["cleartext"] is not False or
                server["url"] != "https://bob-lost-studio.onrender.com/?bls_native=1"):
            raise ValueError("Identidade ou servidor inesperado")
        files = {name[len(prefix):]: hashlib.sha256(archive.read(name)).hexdigest()
                 for name in names if name.startswith(prefix + "public/") and not name.endswith("/")}
        if not {"public/index.html", "public/studio-app.js", "public/android-offline.html"} <= files.keys():
            raise ValueError("Aplicativo incompleto")
        return config, files

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for item in ("project", "apk", "aab"):
        parser.add_argument(item, type=Path)
    args = parser.parse_args()
    config, files = inventory(args.project, "android/app/src/main/assets/")
    for path, prefix in [(args.apk, "assets/"), (args.aab, "base/assets/")]:
        current, other = inventory(path, prefix)
        if config != current or files != other:
            raise ValueError(f"Conteúdo web ou configuração divergente em {path.name}")
    print(f"{len(files)} arquivos web e configuração idênticos nos três pacotes.")
    for path in (args.project, args.apk, args.aab):
        print(hashlib.sha256(path.read_bytes()).hexdigest(), path.name)

if __name__ == "__main__":
    main()
