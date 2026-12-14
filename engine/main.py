"""Audio gateway for VieNeu-TTS, FFmpeg and remote workers."""
import os
import sys
import json
import re
import threading
import time
import shutil
from typing import Optional
from urllib.request import urlopen, Request

from fastapi import FastAPI, HTTPException
from book_audio import register_book_routes, SECRET
from core_tts.vieneu_client import check_ready
from runtime_paths import BOOK_ARTIFACT_ROOT, SAMPLES

os.environ['PATH'] = os.path.dirname(sys.executable) + os.pathsep + os.environ.get('PATH', '')
app = FastAPI(title="Text2Speech · VieNeu-TTS")
register_book_routes(app)


@app.get('/health/ready')
def readiness():
    if not SECRET or not shutil.which('ffmpeg') or not shutil.which('ffprobe'):
        raise HTTPException(503, 'Thiếu khóa Engine hoặc FFmpeg.')
    for directory in (BOOK_ARTIFACT_ROOT, SAMPLES):
        if not directory.is_dir() or not os.access(directory, os.R_OK | os.W_OK):
            raise HTTPException(503, 'Thư mục âm thanh chưa sẵn sàng.')
    return {**check_ready(), 'standard': True, 'clone': True}


def _discover_tunnel_url() -> Optional[str]:
    metrics_url = os.getenv('TUNNEL_METRICS_URL', '').strip()
    if metrics_url:
        try:
            with urlopen(Request(metrics_url, headers={'User-Agent': 'TTS-Engine-AutoRegister/1.0'}), timeout=5) as resp:
                text = resp.read().decode('utf-8', errors='ignore')
                matches = re.findall(r'https://[a-z0-9-]+\.trycloudflare\.com', text)
                if matches:
                    return matches[-1]
        except Exception:
            pass
    log_file = os.getenv('TUNNEL_LOG_FILE', '').strip()
    if log_file and os.path.isfile(log_file):
        try:
            with open(log_file, 'r', encoding='utf-8', errors='ignore') as f:
                matches = re.findall(r'https://[a-z0-9-]+\.trycloudflare\.com', f.read())
                if matches:
                    return matches[-1]
        except Exception:
            pass
    return None


def _auto_register_loop():
    role = os.getenv('ENGINE_NODE_ROLE', '').strip().lower()
    if role not in ('gpu', 'cpu'):
        role = 'gpu' if os.getenv('VIENEU_DEVICE') == 'cuda' else 'cpu'
    backends = [u.strip().rstrip('/') for u in os.getenv('REMOTE_BACKEND_URLS', 'https://text2speech-main-backend.onrender.com').split(',') if u.strip()]
    if not SECRET or not backends:
        return
    last_url = None
    last_sent = 0.0
    while True:
        try:
            tunnel_url = _discover_tunnel_url()
            now = time.time()
            if tunnel_url and (tunnel_url != last_url or now - last_sent >= 120):
                readiness()
                payload = json.dumps({
                    'role': role,
                    'engine_url': tunnel_url,
                    'label': f'docker-{role}-{os.getenv("HOSTNAME", "node")}',
                }).encode('utf-8')
                ok_any = False
                for base in backends:
                    try:
                        req = Request(
                            f'{base}/api/speech/engine-register',
                            data=payload,
                            headers={
                                'Content-Type': 'application/json',
                                'X-Book-Engine-Secret': SECRET,
                                'User-Agent': 'TTS-Engine-AutoRegister/1.0',
                            },
                            method='POST',
                        )
                        with urlopen(req, timeout=15) as resp:
                            if 200 <= resp.status < 300:
                                ok_any = True
                                if tunnel_url != last_url:
                                    print(f'[AUTO-REGISTER] Đã tự động đăng ký node {role.upper()} ({tunnel_url}) -> {base}')
                    except Exception as err:
                        if tunnel_url != last_url:
                            print(f'[AUTO-REGISTER] Chờ kết nối tới {base}: {err}')
                if ok_any:
                    last_url = tunnel_url
                    last_sent = now
        except Exception:
            pass
        time.sleep(10)


@app.on_event('startup')
def _start_auto_register():
    if os.getenv('TUNNEL_METRICS_URL') or os.getenv('TUNNEL_LOG_FILE'):
        threading.Thread(target=_auto_register_loop, daemon=True, name='tunnel-auto-register').start()


@app.on_event('shutdown')
def _unregister_on_shutdown():
    role = os.getenv('ENGINE_NODE_ROLE', '').strip().lower()
    if role == 'gpu' and SECRET:
        backends = [u.strip().rstrip('/') for u in os.getenv('REMOTE_BACKEND_URLS', 'https://text2speech-main-backend.onrender.com').split(',') if u.strip()]
        for base in backends:
            try:
                req = Request(
                    f'{base}/api/speech/engine-register/gpu',
                    headers={'X-Book-Engine-Secret': SECRET, 'User-Agent': 'TTS-Engine-AutoRegister/1.0'},
                    method='DELETE',
                )
                with urlopen(req, timeout=5):
                    pass
            except Exception:
                pass


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host=os.getenv('ENGINE_HOST', '127.0.0.1'), port=8000)
