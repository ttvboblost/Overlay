from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace as Obj
from unittest import TestCase
from unittest.mock import Mock
import subprocess

from .transcribe import transcribe, srt


class TranscriptTests(TestCase):
    def test_no_consent(self):
        with self.assertRaises(PermissionError):
            transcribe("unused", client=Mock())

    def test_chunks(self):
        client = Mock()
        api = client.audio.transcriptions.create
        api.return_value = Obj(words=[Obj(word=" olá", start=0.05, end=0.8)])
        with TemporaryDirectory() as folder:
            path = Path(folder) / "input.mp4"
            subprocess.run(["ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i",
                            "sine=frequency=440:duration=2.4", "-c:a", "aac", str(path)], check=True)
            words = transcribe(path, client=client, consent=True, chunk_seconds=1)
        self.assertEqual(api.call_count, 3)
        self.assertEqual([w.start_ms for w in words], [50, 1050, 2050])
        self.assertLess(words[-1].end_ms, 2500)
        self.assertFalse(Path(api.call_args.kwargs["file"].name).exists())
        result = srt(Obj(start_ms=1000, captions=words[1:]))
        self.assertIn("00:00:00,050 --> 00:00:01,", result)
        self.assertIn("olá olá", result)
