"""Coleta local, somente leitura, para um aparelho Android autorizado por ADB."""
import argparse
import csv
import re
import subprocess
import time

APP = "com.boblost.studio"

def metric(pattern, output):
    match = re.search(pattern, output, re.M)
    return match.group(1) if match else ""

def snapshot(read):
    package = read("dumpsys", "package", APP)
    battery = read("dumpsys", "battery")
    memory = read("dumpsys", "meminfo", APP)
    pid = read("pidof", APP).strip()
    user = read("am", "get-current-user").strip()
    sections = re.split(r"^\s*User (\d+):", package, flags=re.M)
    # Android may list the same user again in a trailing package summary.
    profile = next((body for uid, body in zip(sections[1::2], sections[2::2])
                    if uid == user and re.search(r"\binstalled=(true|false)", body)), "")
    def permission(name):
        return metric(r"android\.permission\." + name + r": granted=(true|false)", profile)
    return {
        "versao": metric(r"versionCode=(\d+)", package),
        "instalado": metric(r"installed=(true|false)", profile),
        "camera": permission("CAMERA"), "microfone": permission("RECORD_AUDIO"),
        "bateria_nivel": metric(r"^\s*level: (\d+)", battery),
        "bateria_escala": metric(r"^\s*scale: (\d+)", battery),
        "bateria_decimos_c": metric(r"^\s*temperature: (-?\d+)", battery),
        "pss_kb": metric(r"TOTAL PSS:\s*(\d+)", memory),
        "processo": pid if re.fullmatch(r"\d+(?: +\d+)*", pid) else ""
    }

def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("csv")
    p.add_argument("--serial")
    p.add_argument("--amostras", type=int, default=1)
    p.add_argument("--intervalo", type=int, default=60)
    args = p.parse_args()
    if args.amostras < 1 or args.intervalo < 5:
        p.error("Use pelo menos uma amostra e intervalo de 5 segundos ou mais.")
    adb = ["adb"] + (["-s", args.serial] if args.serial else [])
    def read(*cmd):
        try:
            result = subprocess.run(adb + ["shell", *cmd], capture_output=True, timeout=15)
            return result.stdout.decode(errors="replace") if result.returncode == 0 else ""
        except subprocess.TimeoutExpired:
            return ""
    if not read("getprop", "ro.build.version.sdk").strip().isdigit():
        p.error("Confira a autorização ADB e selecione um aparelho com --serial.")
    with open(args.csv, "x", newline="", encoding="utf-8") as handle:
        start = time.monotonic()
        for n in range(args.amostras):
            time.sleep(max(0, start + n * args.intervalo - time.monotonic()))
            row = {"segundos": round(time.monotonic() - start, 1), **snapshot(read)}
            if n == 0:
                writer = csv.DictWriter(handle, fieldnames=list(row))
                writer.writeheader()
            writer.writerow(row)
            handle.flush()
            print(f"Amostra {n+1}/{args.amostras}", flush=True)

if __name__ == "__main__":
    main()
