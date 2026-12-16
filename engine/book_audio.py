"""Private, restart-safe audio artifacts for the local or remote book worker."""
import hashlib
import hmac
import json
import os
from pathlib import Path
import re
import shutil
import wave
from typing import List, Literal, Optional
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError

from fastapi import Header, HTTPException, Request as FastAPIRequest
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from core_tts.vieneu_client import synthesize
from core_tts.audio_files import concatenate, duration, normalize_reference, append_silence, preview_clip
from core_tts.model_lock import ModelLock
from core_tts.experimental_cues import strip_cues
from runtime_paths import BACKEND_ROOT, BOOK_ARTIFACT_ROOT, SAMPLES

ENGINE_LOCK = ModelLock()
ROOT = BOOK_ARTIFACT_ROOT
backend_env_file = BACKEND_ROOT / '.env'
SECRET = os.getenv('BOOK_ENGINE_SECRET', '')
if not SECRET and backend_env_file.is_file():
    match = re.search(r'^BOOK_ENGINE_SECRET=([a-f0-9]{64})$', backend_env_file.read_text(encoding='utf-8'), re.MULTILINE)
    SECRET = match.group(1) if match else ''


class PartRequest(BaseModel):
    job_id: str = Field(pattern=r'^[a-f0-9]{24}$')
    part_id: str = Field(pattern=r'^[a-f0-9]{64}$')
    text: str = Field(min_length=0, max_length=1600)
    mode: Literal['standard', 'clone']
    gender: Literal['male', 'female']
    style: Literal['story', 'news', 'normal']
    reference_audio_url: Optional[str] = None
    reference_file: Optional[str] = None
    reference_key: str = Field(min_length=1, max_length=500)
    rate_percent: Optional[int] = Field(default=None, ge=-25, le=50)
    pitch_hz: Optional[int] = Field(default=None, ge=-10, le=10)
    pause_ms: int = Field(default=0, ge=0, le=2000)
    provider: Literal['vieneu'] = 'vieneu'
    preset: Optional[str] = Field(default=None, max_length=80)
    model_revision: Optional[str] = None
    interactive: bool = False


class PreviewRequest(BaseModel):
    job_id: str = Field(pattern=r'^[a-f0-9]{24}$')
    part_id: str = Field(pattern=r'^[a-f0-9]{64}$')
    merged: bool = False


class MergeRequest(BaseModel):
    job_id: str = Field(pattern=r'^[a-f0-9]{24}$')
    part_ids: List[str] = Field(min_length=1, max_length=300)
    interactive: bool = False


class CleanupRequest(BaseModel):
    job_id: str = Field(pattern=r'^[a-f0-9]{24}$')


def authorize(value):
    if not SECRET:
        raise HTTPException(503, 'Chạy npm run books:init và khởi động lại Engine.')
    if not value or not hmac.compare_digest(value, SECRET):
        raise HTTPException(403, 'Endpoint chỉ dành cho worker nội bộ.')


def job_dir(job_id):
    if not re.fullmatch(r'[a-f0-9]{24}', str(job_id or '')):
        raise HTTPException(400, 'Mã công việc không hợp lệ.')
    directory = (ROOT / job_id).resolve()
    if directory.parent != ROOT.resolve():
        raise HTTPException(400, 'Mã công việc không hợp lệ.')
    directory.mkdir(parents=True, exist_ok=True)
    return directory


def artifact_file(job_id: str, filename: str) -> Path:
    if not re.fullmatch(r'[a-zA-Z0-9_.-]+', filename or '') or '..' in filename:
        raise HTTPException(400, 'Tên file âm thanh không hợp lệ.')
    directory = job_dir(job_id)
    target = (directory / filename).resolve()
    if target.parent != directory:
        raise HTTPException(400, 'Đường dẫn file âm thanh không hợp lệ.')
    return target


def prepare_reference_audio(request, directory):
    key = hashlib.sha256(request.reference_key.encode()).hexdigest()
    file = directory / f'ref_{key}.wav'
    if file.is_file():
        return str(file)
    temporary = file.with_suffix('.download')
    try:
        if request.reference_audio_url:
            if not request.reference_audio_url.startswith('https://'):
                raise RuntimeError('URL mẫu phải dùng HTTPS.')
            try:
                with urlopen(Request(request.reference_audio_url, headers={'User-Agent': 'TTS-Book-Worker'}), timeout=120) as response, temporary.open('wb') as output:
                    total = 0
                    while True:
                        chunk = response.read(1024 * 1024)
                        if not chunk:
                            break
                        total += len(chunk)
                        if total > 50 * 1024 * 1024:
                            raise HTTPException(503, detail={'code': 'VOICE_SAMPLE_TOO_LARGE', 'message': 'File giọng mẫu vượt 50 MB. Hãy tải lại mẫu ngắn hơn.', 'retryable': False})
                        output.write(chunk)
            except HTTPError as error:
                # Never expose the signed download URL or the upstream body.
                print(f'[VOICE REFERENCE ERROR] http_status={error.code} provider={request.provider}')
                if error.code == 404:
                    code, message = 'VOICE_SAMPLE_NOT_FOUND', 'Không tìm thấy file giọng mẫu trên R2. Hãy tải lại giọng mẫu hoặc liên hệ quản trị viên.'
                elif error.code in (401, 403):
                    code, message = 'VOICE_SAMPLE_ACCESS_DENIED', 'Không có quyền tải file giọng mẫu từ R2. Kiểm tra cấu hình R2 hoặc liên hệ quản trị viên.'
                else:
                    code, message = 'VOICE_SAMPLE_DOWNLOAD_FAILED', 'Không tải được file giọng mẫu từ R2. Kiểm tra kết nối rồi thử lại.'
                raise HTTPException(503, detail={'code': code, 'message': message, 'retryable': error.code == 429 or error.code >= 500}) from None
            except (URLError, TimeoutError):
                print(f'[VOICE REFERENCE ERROR] network provider={request.provider}')
                raise HTTPException(503, detail={'code': 'VOICE_SAMPLE_NETWORK', 'message': 'Không kết nối được kho giọng mẫu R2. Hãy thử lại sau.', 'retryable': True}) from None
        else:
            name = request.reference_file or ''
            if not re.fullmatch(r'[a-zA-Z0-9_.-]+', name):
                raise RuntimeError('Tên file mẫu không hợp lệ.')
            local = (SAMPLES / name).resolve()
            if local.parent != SAMPLES.resolve() or not local.is_file():
                raise HTTPException(503, detail={'code': 'VOICE_SAMPLE_NOT_FOUND', 'message': 'Không tìm thấy file giọng mẫu trên máy. Hãy tải lại giọng mẫu hoặc liên hệ quản trị viên.', 'retryable': False})
            shutil.copyfile(local, temporary)
        normalized = directory / f'ref_{key}.normalized.wav'
        normalize_reference(temporary, normalized)
        normalized.replace(file)
        return str(file)
    finally:
        temporary.unlink(missing_ok=True)


def request_signature(request):
    # Signed URLs expire, but the reference key and model version identify the audio.
    settings = request.model_dump(exclude={'reference_audio_url', 'interactive'})
    return hashlib.sha256(json.dumps(settings, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def register_book_routes(app):
    @app.get('/book/artifact/{job_id}/{filename}')
    def get_artifact(job_id: str, filename: str, x_book_engine_secret: Optional[str] = Header(default=None)):
        authorize(x_book_engine_secret)
        target = artifact_file(job_id, filename)
        if not target.is_file():
            raise HTTPException(404, 'Không tìm thấy đoạn âm thanh trên Engine.')
        media_type = 'audio/mpeg' if filename.endswith('.mp3') else 'audio/wav'
        return FileResponse(str(target), media_type=media_type, filename=filename)

    @app.put('/book/artifact/{job_id}/{filename}')
    async def put_artifact(job_id: str, filename: str, request: FastAPIRequest, x_book_engine_secret: Optional[str] = Header(default=None)):
        authorize(x_book_engine_secret)
        if not re.fullmatch(r'[a-f0-9]{64}\.wav', filename or ''):
            raise HTTPException(400, 'Chỉ hỗ trợ khôi phục đoạn WAV hợp lệ.')
        target = artifact_file(job_id, filename)
        if target.is_file() and target.stat().st_size > 0:
            return {'status': 'exists', 'output_path': str(target)}
        temp = target.with_suffix('.upload')
        total = 0
        try:
            with temp.open('wb') as out:
                async for chunk in request.stream():
                    if not chunk:
                        continue
                    total += len(chunk)
                    if total > 50 * 1024 * 1024:
                        raise HTTPException(413, 'Đoạn âm thanh tải lên vượt 50 MB.')
                    out.write(chunk)
            if total == 0:
                raise HTTPException(400, 'Dữ liệu âm thanh rỗng.')
            temp.replace(target)
            return {'status': 'stored', 'output_path': str(target)}
        finally:
            temp.unlink(missing_ok=True)

    @app.post('/book/part')
    def make_part(request: PartRequest, x_book_engine_secret: Optional[str] = Header(default=None)):
        authorize(x_book_engine_secret)
        request.text = strip_cues(request.text)
        with ENGINE_LOCK.priority(request.interactive, request.job_id):
            directory = job_dir(request.job_id)
            output = directory / f'{request.part_id}.wav'
            metadata = output.with_suffix('.json')
            signature = request_signature(request)
            if output.is_file() and metadata.is_file():
                try:
                    info = json.loads(metadata.read_text(encoding='utf-8'))
                except (ValueError, OSError):
                    info = {}
                if info.get('signature') == signature:
                    seconds = duration(output)
                    return {'output_path': str(output), 'duration_seconds': seconds,
                            'speech_duration_seconds': info.get('speech_duration_seconds', max(0, seconds-request.pause_ms/1000))}
            temporary = directory / f'{request.part_id}.tmp.wav'
            padded = directory / f'{request.part_id}.padded.wav'
            try:
                if not request.text.strip():
                    if not request.pause_ms:
                        raise HTTPException(400, 'Đoạn nghỉ không có thời lượng.')
                    with wave.open(str(temporary), 'wb') as silence:
                        silence.setnchannels(1)
                        silence.setsampwidth(2)
                        silence.setframerate(24000)
                        silence.writeframes(b'\x00\x00' * round(24000 * request.pause_ms / 1000))
                else:
                    reference_audio = prepare_reference_audio(request, directory) if request.mode == 'clone' else None
                    synthesize(request, reference_audio, temporary, SECRET)
                speech_seconds = duration(temporary) if request.text.strip() else 0
                if request.pause_ms and request.text.strip():
                    append_silence(temporary, padded, request.pause_ms)
                    padded.replace(temporary)
                seconds = duration(temporary)
                temporary.replace(output)
                metadata.write_text(json.dumps({'signature': signature, 'duration_seconds': seconds, 'speech_duration_seconds': speech_seconds}), encoding='utf-8')
                return {'output_path': str(output), 'duration_seconds': seconds, 'speech_duration_seconds': speech_seconds}
            except HTTPException:
                raise
            except FileNotFoundError as error:
                # Local paths only: upstream download URLs are never used as file paths.
                print(f'[BOOK PART ERROR] FileNotFoundError: file={error.filename!r}, winerror={getattr(error, "winerror", None)}')
                raise HTTPException(503, detail={
                    'message': 'Không đọc hoặc tạo được file âm thanh tạm. Kiểm tra đường dẫn và FFmpeg trong log Engine; khởi động lại Engine sau cập nhật rồi tiếp tục yêu cầu.',
                    'code': 'AUDIO_FILE_NOT_FOUND', 'retryable': False,
                })
            except Exception as error:
                # Do not include presigned URLs or arbitrary internal exception data in the response.
                print(f'[BOOK PART ERROR] {type(error).__name__}')
                message = 'Không tạo được đoạn âm thanh bằng VieNeu. Kiểm tra dịch vụ VieNeu, file giọng mẫu và FFmpeg.'
                raise HTTPException(503, message)
            finally:
                temporary.unlink(missing_ok=True)
                padded.unlink(missing_ok=True)

    @app.post('/book/preview')
    def preview(request: PreviewRequest, x_book_engine_secret: Optional[str] = Header(default=None)):
        authorize(x_book_engine_secret)
        with ENGINE_LOCK.priority(True, request.job_id):
            directory = job_dir(request.job_id)
            source = directory / (f'final_{request.part_id}.mp3' if request.merged else f'{request.part_id}.wav')
            if not source.is_file():
                raise HTTPException(409, 'Thiếu đoạn nghe thử. Hãy tạo lại.')
            output = directory / f'preview_{request.part_id}.mp3'
            temporary = directory / f'preview_{request.part_id}.tmp.mp3'
            try:
                if not output.is_file():
                    preview_clip(source, temporary)
                    temporary.replace(output)
                return {'output_path': str(output), 'duration_seconds': duration(output)}
            except Exception:
                raise HTTPException(503, 'Không tạo được đoạn nghe thử. Kiểm tra FFmpeg rồi thử lại.')
            finally:
                temporary.unlink(missing_ok=True)

    @app.post('/book/merge')
    def merge(request: MergeRequest, x_book_engine_secret: Optional[str] = Header(default=None)):
        authorize(x_book_engine_secret)
        if any(not re.fullmatch(r'[a-f0-9]{64}', part) for part in request.part_ids):
            raise HTTPException(400, 'Mã đoạn không hợp lệ.')
        with ENGINE_LOCK.priority(request.interactive, request.job_id):
            directory = job_dir(request.job_id)
            files = [directory / f'{part}.wav' for part in request.part_ids]
            if any(not file.is_file() for file in files):
                raise HTTPException(409, 'Thiếu đoạn âm thanh; worker cần tạo lại đoạn bị mất.')
            digest = hashlib.sha256('|'.join(request.part_ids).encode()).hexdigest()
            output = directory / f'final_{digest}.mp3'
            temporary = directory / f'final_{digest}.tmp.mp3'
            try:
                if not output.is_file():
                    concatenate(files, temporary, mp3=True)
                    duration(temporary)
                    temporary.replace(output)
                return {'output_path': str(output), 'duration_seconds': duration(output)}
            except Exception:
                raise HTTPException(503, 'Không ghép được âm thanh. Kiểm tra FFmpeg và dung lượng đĩa.')
            finally:
                temporary.unlink(missing_ok=True)

    @app.post('/book/cleanup')
    def cleanup(request: CleanupRequest, x_book_engine_secret: Optional[str] = Header(default=None)):
        authorize(x_book_engine_secret)
        with ENGINE_LOCK.cleanup(request.job_id):
            directory = (ROOT / request.job_id).resolve()
            if directory.parent != ROOT.resolve():
                raise HTTPException(400, 'Mã công việc không hợp lệ.')
            if directory.is_dir():
                shutil.rmtree(directory)
        return {'status': 'ok'}
