"""Test-only stand-in for faster-whisper (the real one downloads a model from the internet).
FAKE_WHISPER_GPU=load-fails   : the graphics card can't even load (no NVIDIA libraries) -> processor
FAKE_WHISPER_GPU=runtime-fails: loads on the graphics card but fails when transcribing (missing cuBLAS DLL) -> retry on processor
"""
import os
from collections import namedtuple

__version__ = "0-test"
Seg = namedtuple("Seg", "text")
Info = namedtuple("Info", "language")


class WhisperModel:
    def __init__(self, name, device="auto", compute_type="int8"):
        mode = os.environ.get("FAKE_WHISPER_GPU", "load-fails")
        if device == "cuda" and mode == "load-fails":
            raise RuntimeError("CUDA failed with error: no CUDA-capable device is detected")
        self.device, self.mode = device, mode

    def transcribe(self, path, language=None, vad_filter=True):
        if self.device == "cuda" and self.mode == "runtime-fails":
            def boom():
                raise RuntimeError("Library cublas64_12.dll is not found or cannot be loaded")
                yield
            return boom(), Info("en")
        if not _loud(path):
            return iter([Seg("")]), Info(language or "en")
        return iter([Seg(" " + _next_scripted() + " ")]), Info(language or "en")


def _next_scripted():
    """FAKE_WHISPER_SCRIPT=file with one phrase per line: each loud recording 'hears' the next phrase."""
    f = os.environ.get("FAKE_WHISPER_SCRIPT")
    if f and os.path.exists(f):
        lines = open(f, encoding="utf-8").read().splitlines()
        if lines:
            open(f, "w", encoding="utf-8").write("\n".join(lines[1:]))
            return lines[0]
    return "hello from the test"


def _loud(path):
    """True if the recording contains real sound (decoded with PyAV, which the real faster-whisper also uses)."""
    try:
        import av
        import numpy as np
        peak = 0.0
        with av.open(path) as f:
            for frame in f.decode(audio=0):
                a = frame.to_ndarray().astype("float32")
                if a.dtype.kind == "f" and np.abs(a).max() <= 1.5:
                    a = a * 32768
                peak = max(peak, float(np.sqrt(np.mean(a ** 2))))
        return peak > 300
    except Exception:
        return os.path.getsize(path) > 2000
