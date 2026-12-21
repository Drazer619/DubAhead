"""Run after setup. Generate the input locally so the test needs no recordings."""
import base64
import io
from pathlib import Path
import sys
import wave

import numpy as np
from scipy.signal import resample_poly

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from engine import Engine, VoiceMap


def main():
    engine = Engine()
    samples, rate = engine.speech(
        "Hello everyone. Today we are going to learn a new language together.", 0, "en"
    )
    clip = np.pad(resample_poly(samples, 16000, rate), (4000, 8000))
    for target in ("hi", "en"):
        result = engine.process(clip, VoiceMap(), target=target)
        assert result["source"] == "en" and result["cues"], result["source"]
        for cue in result["cues"]:
            assert cue["target"] == target
            assert 0 <= cue["start"] < cue["end"] <= len(clip) / 16000 + 0.001
            if target == "hi":
                assert any("\u0900" <= char <= "\u097f" for char in cue["text"])
            with wave.open(io.BytesIO(base64.b64decode(cue["audio"]))) as wav:
                seconds = wav.getnframes() / wav.getframerate()
                assert abs(seconds - (cue["end"] - cue["start"])) < 0.001
        print(f"English to {target} passed with {len(result['cues'])} timed lines.")


if __name__ == "__main__":
    main()
