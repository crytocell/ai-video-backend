
import os
import io
import wave
import base64
import hmac
import time
import logging
from pathlib import Path
from functools import lru_cache

from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel
from piper import PiperVoice, SynthesisConfig

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("flow-piper")

app = FastAPI(title="Flow AI Piper Worker")

VOICES_DIR = Path(os.getenv("PIPER_VOICES_DIR", "/app/voices"))
MAX_TEXT_LENGTH = 3000

VOICE_MODELS = {
    "en_US-lessac-medium": "en_US-lessac-medium",
    "en_GB-alan-medium": "en_GB-alan-medium",
    "american-female": "en_US-lessac-medium",
    "british-male": "en_GB-alan-medium",
    "default": "en_US-lessac-medium",
}


class SpeechRequest(BaseModel):
    text: str
    language: str = "English"
    accent: str = "American"
    voiceModel: str = "default"
    settings: dict = {}
    outputFormat: str = "wav"


@lru_cache(maxsize=1)
def load_voice(model_name: str):
    model_path = VOICES_DIR / f"{model_name}.onnx"

    if not model_path.is_file():
        raise RuntimeError("Voice model is not installed")

    logger.info("Loading voice model: %s", model_name)
    return PiperVoice.load(str(model_path))


def verify_secret(provided_secret):
    expected_secret = os.getenv("WORKER_SECRET", "")

    if len(expected_secret) < 32:
        return False

    if not isinstance(provided_secret, str):
        return False

    return hmac.compare_digest(
        expected_secret.encode("utf-8"),
        provided_secret.encode("utf-8")
    )


@app.get("/health")
def health():
    return {
        "success": True,
        "service": "flow-piper",
        "status": "running"
    }


@app.post("/")
def generate_speech(
    request: SpeechRequest,
    x_worker_secret: str = Header(default="")
):
    if not verify_secret(x_worker_secret):
        raise HTTPException(status_code=401, detail="Unauthorized")

    text = request.text.strip()

    if not text:
        raise HTTPException(status_code=400, detail="Text is required")

    if len(text) > MAX_TEXT_LENGTH:
        raise HTTPException(status_code=400, detail="Text is too long")

    if request.language.lower() != "english":
        raise HTTPException(status_code=400, detail="Only English is supported")

    if request.accent.lower() not in ("american", "british"):
        raise HTTPException(status_code=400, detail="Unsupported accent")

    if request.outputFormat.lower() != "wav":
        raise HTTPException(status_code=400, detail="Only WAV output is supported")

    requested_model = (request.voiceModel or "default").strip().lower()

    if requested_model not in VOICE_MODELS:
        raise HTTPException(status_code=400, detail="Unsupported voice model")

    model_name = VOICE_MODELS[requested_model]

    if requested_model == "default":
        if request.accent.lower() == "british":
            model_name = "en_GB-alan-medium"

    settings = request.settings or {}

    try:
        speed = float(settings.get("speed", 1.0))
        volume = float(settings.get("volume", 1.0))
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="Invalid voice settings")

    if not 0.5 <= speed <= 2.0:
        raise HTTPException(status_code=400, detail="Speed must be between 0.5 and 2")

    if not 0.0 <= volume <= 1.0:
        raise HTTPException(status_code=400, detail="Volume must be between 0 and 1")

    try:
        voice = load_voice(model_name)

        synthesis_config = SynthesisConfig(
            length_scale=1.0 / speed,
            volume=volume
        )

        audio_buffer = io.BytesIO()

        with wave.open(audio_buffer, "wb") as wav_file:
            voice.synthesize_wav(
                text,
                wav_file,
                syn_config=synthesis_config
            )

        audio_bytes = audio_buffer.getvalue()

        with wave.open(io.BytesIO(audio_bytes), "rb") as wav_reader:
            duration = (
                wav_reader.getnframes() / wav_reader.getframerate()
                if wav_reader.getframerate()
                else 0
            )

        return {
            "success": True,
            "audioBase64": base64.b64encode(audio_bytes).decode("ascii"),
            "contentType": "audio/wav",
            "format": "wav",
            "duration": round(duration, 2),
            "voiceId": model_name,
            "accent": request.accent,
            "language": "English"
        }

    except HTTPException:
        raise
    except Exception:
        logger.exception("Speech generation failed")
        raise HTTPException(
            status_code=500,
            detail="Speech generation failed"
        )
