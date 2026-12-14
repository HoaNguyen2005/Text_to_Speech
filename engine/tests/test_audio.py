"""Offline gateway tests. Run from engine/ with python -m unittest discover -s tests."""
import io
import json
import os
import socket
import subprocess
import tempfile
import threading
import time
import unittest
import wave
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException
from pydantic import ValidationError
import uvicorn

import book_audio
import main
from core_tts import vieneu_client as client


def write_wave(path):
    with wave.open(str(path), 'wb') as audio:
        audio.setparams((1, 2, 24000, 0, 'NONE', ''))
        audio.writeframes(bytes(24000))


class AudioGateway(unittest.TestCase):
    def test_lecture_http(self):
        """Exercise the real Node renderer, HTTP routes, MP3 and subtitle generation."""
        def synth(request, timeout):
            data = json.loads(request.data)
            self.assertEqual(data['preset'], 'Trúc Ly')
            self.assertEqual(data['model_revision'], client.MODEL_REVISION)
            output = root / data['job_id'] / (data['part_id'] + '.vieneu.wav')
            write_wave(output)
            return io.BytesIO(json.dumps(dict(model_revision=client.MODEL_REVISION,
                                               output_path=str(output))).encode())

        with tempfile.TemporaryDirectory(dir=Path.cwd()) as tmp, socket.socket() as sock:
            root = Path(tmp).resolve()
            sock.bind(('127.0.0.1', 0))
            address = 'http://127.0.0.1:' + str(sock.getsockname()[1])
            config = uvicorn.Config(main.app, log_level='error', lifespan='off')
            server = uvicorn.Server(config)
            thread = threading.Thread(target=server.run, kwargs={'sockets': [sock]}, daemon=True)
            with patch.multiple(book_audio, ROOT=root, SECRET='fixture'), patch.object(client, 'urlopen', synth):
                thread.start()
                try:
                    for _ in range(100):
                        if server.started:
                            break
                        time.sleep(0.05)
                    self.assertTrue(server.started)
                    subprocess.run(['node', str(Path(__file__).with_name('lecture.cjs')), address],
                                   env=dict(os.environ, BOOK_ARTIFACT_ROOT=str(root), BOOK_ENGINE_SECRET='fixture'),
                                   check=True, timeout=45)
                    self.assertEqual(list(root.iterdir()), [])
                finally:
                    server.should_exit = True
                    thread.join(5)

    def test_vieneu_only(self):
        routes = {route.path: route.endpoint for route in main.app.routes}
        self.assertNotIn('/generate', routes)
        self.assertFalse(any('prefetch' in route for route in routes))
        job = 'a' * 24
        params = dict(job_id=job, part_id='1' * 64, text='Xin chào.', mode='standard',
                      gender='female', style='normal', reference_key='sample', preset='Trúc Ly',
                      model_revision=client.MODEL_REVISION, pause_ms=200)
        with self.assertRaises(ValidationError):
            book_audio.PartRequest(**params, provider='unsupported')
        part = book_audio.PartRequest(**params)
        self.assertEqual(part.provider, 'vieneu')
        with tempfile.TemporaryDirectory(dir=Path.cwd()) as tmp:
            root = Path(tmp).resolve()
            write_wave(root / 'sample.wav')
            calls = []

            def fake_service(request, timeout):
                data = json.loads(request.data)
                calls.append(data)
                output = root / job / (data['part_id'] + '.vieneu.wav')
                write_wave(output)
                result = dict(model_revision=client.MODEL_REVISION, output_path=str(output))
                return io.BytesIO(json.dumps(result).encode())

            with patch.multiple(book_audio, ROOT=root, SAMPLES=root, SECRET='test'), patch.object(client, 'urlopen', fake_service):
                make_part = routes['/book/part']
                with self.assertRaises(HTTPException) as error:
                    make_part(part, 'incorrect')
                self.assertEqual(error.exception.status_code, 403)
                first = make_part(part, 'test')
                self.assertAlmostEqual(first['duration_seconds'], 0.7, places=2)
                self.assertEqual(make_part(part, 'test'), first)
                self.assertEqual(len(calls), 1)
                self.assertEqual(calls[0]['preset'], 'Trúc Ly')
                clone = part.model_copy(update=dict(part_id='2' * 64, mode='clone', preset=None, reference_file='sample.wav'))
                make_part(clone, 'test')
                self.assertTrue(Path(calls[-1]['reference_path']).is_file())
                preview = routes['/book/preview'](book_audio.PreviewRequest(job_id=job, part_id=part.part_id), 'test')
                self.assertTrue(0 < preview['duration_seconds'] <= 30)
                merge = book_audio.MergeRequest(job_id=job, part_ids=[part.part_id, clone.part_id])
                self.assertGreater(routes['/book/merge'](merge, 'test')['duration_seconds'], 1)
                routes['/book/cleanup'](book_audio.CleanupRequest(job_id=job), 'test')
                self.assertFalse((root / job).exists())

    def test_health_requires_matching_model(self):
        for version in ['wrong', client.MODEL_REVISION]:
            response = dict(status='ok', model_revision=version, device='cpu')
            with patch.object(client, 'urlopen', return_value=io.BytesIO(json.dumps(response).encode())):
                if version == client.MODEL_REVISION:
                    self.assertEqual(client.check_ready()['device'], 'cpu')
                else:
                    with self.assertRaises(HTTPException) as error:
                        client.check_ready()
                    self.assertEqual(error.exception.status_code, 503)
