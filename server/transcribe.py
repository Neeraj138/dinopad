#!/usr/bin/env python3
"""Transcribe an audio/video file locally with faster-whisper.

Prints one JSON object per line: {"info": {...}} first, then {"seg": [start, end, text], "progress": 0..1}.
Exits 3 with {"error": "missing"} when faster-whisper isn't installed.
"""
import json
import sys

try:
    from faster_whisper import WhisperModel
except ImportError:
    print(json.dumps({"error": "missing"}), flush=True)
    sys.exit(3)

path = sys.argv[1]
size = sys.argv[2] if len(sys.argv) > 2 else "small"
model = WhisperModel(size, device="cpu", compute_type="int8")
segments, info = model.transcribe(path, vad_filter=True, beam_size=1)
duration = max(float(info.duration or 0), 1.0)
print(json.dumps({"info": {"lang": info.language, "duration": info.duration}}), flush=True)
for s in segments:
    print(json.dumps({"seg": [round(s.start, 2), round(s.end, 2), s.text.strip()], "progress": min(1.0, s.end / duration)}), flush=True)
