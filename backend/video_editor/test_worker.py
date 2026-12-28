import subprocess
import tempfile
from pathlib import Path
from types import SimpleNamespace as Obj
from unittest import TestCase
from unittest.mock import Mock
from .worker import run, check_audio
from .highlights import Highlights, Selection


class WorkerTests(TestCase):
    def test_audio_to_clip(self):
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder) / "audio.m4a")
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                            "sine=duration=33", "-c:a", "aac", path], check=True)
            client = Mock()
            client.audio.transcriptions.create.return_value = Obj(words=[
                Obj(word="Teste", start=i, end=i+0.8) for i in range(33)])
            client.responses.parse.return_value = Obj(output_parsed=Highlights(clips=[
                Selection(first=1, last=31, title="Teste", score=80, summary="ok", rationale="ok")]))
            clip = run(path, "vertical", client, "mock")["clips"][0]
            self.assertEqual(clip["start_ms"], 1000)
            self.assertEqual(clip["end_ms"], 31800)
            self.assertIn("00:00:00,000 -->", clip["srt"])
            self.assertNotIn("captions", clip)

    def test_reject_video(self):
        with tempfile.TemporaryDirectory() as folder:
            path = str(Path(folder) / "video.mp4")
            subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                            "color=size=32x32:duration=1", "-c:v", "mpeg4", path], check=True)
            with self.assertRaises(ValueError):
                check_audio(path)
