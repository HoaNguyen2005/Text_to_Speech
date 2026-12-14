FROM python:3.10-slim-bookworm
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 HF_HOME=/home/tts/.cache/huggingface
RUN sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources \
    && apt-get -o Acquire::Retries=3 update \
    && apt-get install -y --no-install-recommends ca-certificates ffmpeg libsndfile1 libgomp1 \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 1000 tts \
    && mkdir -p /app/backend/data/book-audio /home/tts/.cache \
    && chown -R tts:tts /app /home/tts
COPY requirements.txt /tmp/vieneu-requirements.txt
RUN --mount=type=cache,target=/root/.cache/pip \
    PIP_CACHE_DIR=/root/.cache/pip pip install --disable-pip-version-check -r /tmp/vieneu-requirements.txt
WORKDIR /app/vieneu
COPY --chown=tts:tts app.py ./
USER tts
EXPOSE 8001
CMD ["uvicorn","app:app","--host","0.0.0.0","--port","8001"]
