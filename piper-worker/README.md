# Flow AI Studio — Piper Voice Worker

This service provides text-to-speech generation for Flow AI Studio using Piper.

## Features

- English American and British voices
- WAV audio output
- Adjustable speech speed and volume
- API authentication using WORKER_SECRET
- Health-check endpoint

## Deployment

This service is designed to run as a Docker-based web service.

## Security

The WORKER_SECRET must be configured as a private environment secret. Never commit secrets to this repository.