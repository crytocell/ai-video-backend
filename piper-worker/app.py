
import os
import io
import wave
import base64
import hmac
import logging
from pathlib import Path
from functools import lru_cache

from fastapi import FastAPI, Header
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from piper import PiperVoice, SynthesisConfig

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("flow-piper")

app = FastAPI(title="Flow AI Piper Worker")

VOICES_DIR = Path(os.getenv("PIPER_VOICES_DIR", "/app/voices"))
MAX_TEXT_LENGTH = 3000

VOICE_MODELS = {
    "default": "en_US-lessac-medium",
    "american": "en_US-lessac-medium",
    "american-female": "en_US-lessac-medium",
    "en_US-lessac-medium": "en_US-lessac-medium",
    "british": "en_GB-alan-medium",
    "british-male": "en_GB-alan-medium",
    "en_GB-alan-medium": "en_GB-alan-medium"
}


class SpeechRequest(BaseModel):
    text: str
    language: str = "English"
    accent: str = "American"
    voiceModel: str | None = None
    settings: dict = {}
    outputFormat: str = "wav"


@lru_cache(maxsize=1)
def load_voice(model_name):
    model_path = VOICES_DIR / f"{model_name}.onnx"

    if not model_path.is_file():
        raise RuntimeError("Voice model is not installed")

    return PiperVoice.load(str(model_path))


def verify_secret(provided):
    expected = os.getenv("WORKER_SECRET", "")

    if len(expected) < 32 or not provided:
        return False

    return hmac.compare_digest(
        expected.encode(),
        provided.encode()
    )


def error_response(message, status):
    return JSONResponse(
        status_code=status,
        content={"success": False, "message": message}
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
        return error_response("Unauthorized", 401)

    text = request.text.strip()

    if not text or len(text) > MAX_TEXT_LENGTH:
        return error_response("Invalid speech text", 400)

    if request.language.lower() != "english":
        return error_response("Only English is supported", 400)

    accent = request.accent.lower()

    if accent not in ("american", "british"):
        return error_response("Unsupported accent", 400)

    if request.outputFormat.lower() != "wav":
        return error_response("Only WAV output is supported", 400)

    requested = (request.voiceModel or "default").strip()

    model_name = VOICE_MODELS.get(requested)

    if not model_name:
        model_name = VOICE_MODELS.get(requested.lower())

    if not model_name:
        return error_response("Unsupported voice model", 400)

    if request.voiceModel is None or requested.lower() == "default":
        model_name = (
            "en_GB-alan-medium"
            if accent == "british"
            else "en_US-lessac-medium"
        )

    settings = request.settings or {}

    try:
        speed = float(settings.get("speed", 1))
        volume = float(settings.get("volume", 1))
    except (TypeError, ValueError):
        return error_response("Invalid voice settings", 400)

    if not 0.5 <= speed <= 2:
        return error_response("Invalid speech speed", 400)

    if not 0 <= volume <= 1:
        return error_response("Invalid speech volume", 400)

    try:
        voice = load_voice(model_name)

        config = SynthesisConfig(
            length_scale=1.0 / speed,
            volume=volume
        )

        audio_buffer = io.BytesIO()

        with wave.open(audio_buffer, "wb") as wav_file:
            voice.synthesize_wav(
                text,
                wav_file,
                syn_config=config
            )

        audio = audio_buffer.getvalue()

        with wave.open(io.BytesIO(audio), "rb") as reader:
            duration = reader.getnframes() / reader.getframerate()

        return {
            "success": True,
            "audioBase64": base64.b64encode(audio).decode("ascii"),
            "contentType": "audio/wav",
            "format": "wav",
            "duration": round(duration, 2),
            "voiceId": model_name,
            "accent": request.accent,
            "language": "English"
        }

    except Exception:
        logger.exception("Piper speech generation failed")
        return error_response("Speech generation failed", 500)
