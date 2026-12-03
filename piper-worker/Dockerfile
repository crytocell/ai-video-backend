FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV PIPER_VOICES_DIR=/app/voices

WORKDIR /app

COPY piper-worker/requirements.txt ./requirements.txt

RUN pip install --no-cache-dir -r requirements.txt

RUN mkdir -p /app/voices && \
    python -m piper.download_voices \
    --download-dir /app/voices \
    en_US-lessac-medium \
    en_GB-alan-medium

COPY piper-worker/app.py ./app.py

EXPOSE 10000

CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "10000"]