"""Read-only check of two locally signed APKs; never installs or signs."""
import argparse
import hashlib
import re
import subprocess
from pathlib import Path

PACKAGE = "com.boblost.studio"
OFFICIAL = "98a23f3e472615204e72bc5d08c0132189a2534a1cd922a2564a3d1692affc60"

def parse_apk(badging, signer):
    package = re.search(r"(?m)^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'", badging)
    certs = re.findall(r"(?im)^Signer #\d+ certificate SHA-256 digest: ([a-f0-9]{64})\s*$", signer)
    if not package or package.group(1) != PACKAGE or len(certs) != 1 or certs[0].lower() != OFFICIAL:
        raise ValueError("Pacote ou certificado oficial inválido. Não desinstale a versão atual.")
    code = int(package.group(2))
    if not 1 <= code <= 2100000000:
        raise ValueError("versionCode inválido")
    return code, package.group(3)

def verify_pair(previous, candidate):
    if candidate[0] <= previous[0]:
        raise ValueError("O novo versionCode deve ser maior que o APK anterior")
    return True

def find_tool(folder, name):
    for suffix in ("", ".exe", ".bat"):
        path = folder / (name + suffix)
        if path.is_file():
            return str(path.resolve())
    raise ValueError(f"Build Tools sem {name}")

def inspect(apk, folder):
    if not apk.is_file() or apk.suffix.lower() != ".apk":
        raise ValueError("Informe um APK válido")
    apk = str(apk.resolve())
    def tool(name, *args):
        return subprocess.run([find_tool(folder,name), *args], check=True, text=True,
                              capture_output=True, timeout=90).stdout
    signer = tool("apksigner", "verify", "--verbose", "--print-certs", apk)
    return parse_apk(tool("aapt", "dump", "badging", apk), signer)

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("previous", type=Path, help="APK instalado/anterior com versão confirmada")
    parser.add_argument("candidate", type=Path, help="APK release assinado no Android Studio")
    parser.add_argument("--build-tools", type=Path, required=True)
    args=parser.parse_args()
    try:
        old = inspect(args.previous, args.build_tools)
        new = inspect(args.candidate, args.build_tools)
        verify_pair(old,new)
        print(f"Assinatura oficial e pacote idênticos; build {old[0]} ({old[1]}) → {new[0]} ({new[1]}).")
        with args.candidate.open("rb") as apk:
            digest=hashlib.sha256()
            for chunk in iter(lambda: apk.read(1024 * 1024), b""):
                digest.update(chunk)
            print("SHA-256:", digest.hexdigest())
        print("Confirme que o APK anterior corresponde ao build instalado. Teste fora de live. Nada foi instalado.")
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        parser.exit(1, "Verificação recusada: " + str(error) + "\n")

if __name__=="__main__":
    main()
