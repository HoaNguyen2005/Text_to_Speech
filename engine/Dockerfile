FROM python:3.10-slim-bookworm AS system
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources \
    && rm -f /etc/apt/apt.conf.d/docker-clean \
    && apt-get -o Acquire::Retries=3 update \
    && apt-get -o Acquire::Retries=3 install -y --no-install-recommends ca-certificates ffmpeg libsndfile1 libgomp1 \
    && rm -rf /var/lib/apt/lists/*

FROM system AS runtime
COPY requirements.txt /tmp/requirements.txt
RUN --mount=type=cache,target=/root/.cache/pip pip install -r /tmp/requirements.txt

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUTF8=1 \
    ENGINE_HOST=0.0.0.0 \
    BOOK_ARTIFACT_ROOT=/app/backend/data/book-audio \
    AUDIO_ROOT=/app/backend/public/audio

# Match the backend UID/GID for shared audio volumes.
RUN groupadd --gid 1000 tts \
    && useradd --uid 1000 --gid 1000 --create-home tts \
    && mkdir -p /app/engine /app/backend/data/book-audio /app/backend/public/audio/samples \
    && chown -R tts:tts /app
WORKDIR /app/engine
COPY --chown=tts:tts main.py book_audio.py runtime_paths.py ./
COPY --chown=tts:tts core_tts/ ./core_tts/
USER tts
EXPOSE 8000
CMD ["python", "-u", "main.py"]
