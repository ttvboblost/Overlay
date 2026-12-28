"""Read only a local, audio-only MP4 from the authenticated Studio route."""
import json
import os
import subprocess
import sys
from .transcribe import analyze, srt


def check_audio(path):
    raw = subprocess.check_output([
        "ffprobe", "-v", "error", "-protocol_whitelist", "file",
        "-f", "mov", "-show_entries", "stream=codec_type,codec_name,duration",
        "-of", "json", path], timeout=15)
    tracks = json.loads(raw)["streams"]
    if len(tracks) != 1 or tracks[0]["codec_type"] != "audio" or tracks[0]["codec_name"] != "aac":
        raise ValueError("AAC audio only")
    if not 0 < float(tracks[0]["duration"]) <= 1801:
        raise ValueError("Invalid duration")


def run(path, mode, client, model):
    check_audio(path)
    clips = analyze(path, mode=mode, client=client, model=model, consent=True)
    return {"clips": [dict(c.model_dump(exclude={"captions"}), srt=srt(c)) for c in clips]}


if __name__ == "__main__":
    from openai import OpenAI
    print(json.dumps(run(sys.argv[1], sys.argv[2], OpenAI(timeout=90, max_retries=1),
                         os.environ["BLS_EDITOR_MODEL"]), ensure_ascii=False))
