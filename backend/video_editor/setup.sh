#!/usr/bin/env bash
# Run from the repository root after npm ci.
set -euo pipefail
python3 -m venv .editor-python
.editor-python/bin/python -m pip install -r backend/video_editor/requirements.txt
command -v ffmpeg >/dev/null || { echo "FFmpeg ausente no ambiente" >&2; exit 1; }
command -v ffprobe >/dev/null || { echo "ffprobe ausente no ambiente" >&2; exit 1; }
export PATH="$PWD/.editor-python/bin:$PATH"
ffmpeg -version >/dev/null
ffprobe -version >/dev/null
python3 -c 'import openai, pydantic'
python3 -m unittest backend.video_editor.test_highlights backend.video_editor.test_transcribe backend.video_editor.test_worker
