"""Server-side processing of trusted local uploads after explicit consent."""
from pathlib import Path
from tempfile import TemporaryDirectory
import subprocess
import wave

from .schemas import CaptionWord
from .highlights import suggest


def transcribe(path, *, client, consent=False, chunk_seconds=300):
    if not consent:
        raise PermissionError("Autorização para envio de áudio necessária")
    if not 1 <= chunk_seconds <= 600:
        raise ValueError("Invalid chunk duration")
    source = Path(path).resolve(strict=True)
    if not source.is_file():
        raise ValueError("Expected local media")
    words = []
    offset = 0
    with TemporaryDirectory(prefix="bls-audio-") as folder:
        while True:
            target = Path(folder) / "speech.wav"
            subprocess.run([
                "ffmpeg", "-nostdin", "-v", "error", "-y", "-protocol_whitelist", "file",
                "-ss", str(offset), "-i", str(source), "-t", str(chunk_seconds),
                "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "16000",
                "-c:a", "pcm_s16le", str(target)
            ], check=True, timeout=180, capture_output=True)
            with wave.open(str(target), "rb") as audio:
                frames = audio.getnframes()
            if not frames:
                break
            with target.open("rb") as stream:
                answer = client.audio.transcriptions.create(
                    file=stream, model="whisper-1", response_format="verbose_json",
                    timestamp_granularities=["word"])
            if answer.words is None:
                raise ValueError("Missing word timestamps")
            for token in answer.words:
                start = max(0, round(token.start * 1000))
                end = min(frames // 16, round(token.end * 1000))
                if end > start and token.word.strip():
                    words.append(CaptionWord(text=token.word.strip(),
                        start_ms=offset * 1000 + start, end_ms=offset * 1000 + end))
            if frames < chunk_seconds * 16000:
                break
            offset += chunk_seconds
    return words


def analyze(path, *, client, model, mode, consent=False):
    if mode not in ("vertical", "horizontal"):
        raise ValueError("Invalid mode")
    words = transcribe(path, client=client, consent=consent)
    return suggest(words, mode, client=client, model=model)


def srt(clip):
    def stamp(ms):
        seconds, millis = divmod(ms, 1000)
        minutes, seconds = divmod(seconds, 60)
        hours, minutes = divmod(minutes, 60)
        return f"{hours:02}:{minutes:02}:{seconds:02},{millis:03}"

    blocks = []
    line = []
    for word in clip.captions:
        if line and (len(line) >= 7 or word.end_ms - line[0].start_ms > 3000
                     or word.start_ms - line[-1].end_ms > 600):
            blocks.append(line)
            line = []
        line.append(word)
    if line:
        blocks.append(line)
    result = []
    for i, group in enumerate(blocks, 1):
        start = stamp(group[0].start_ms - clip.start_ms)
        end = stamp(group[-1].end_ms - clip.start_ms)
        text = " ".join(" ".join(w.text.split()) for w in group)
        result.append(f"{i}\n{start} --> {end}\n{text}\n")
    return "\n".join(result)
