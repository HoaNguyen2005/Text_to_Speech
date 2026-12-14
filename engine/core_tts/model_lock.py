"""Serialize file publication and inference, prioritizing interactive previews."""
import threading
from contextlib import contextmanager
from fastapi import HTTPException


class ModelLock:
    def __init__(self):
        self._condition = threading.Condition()
        self._busy = False
        self._interactive_waiters = 0
        self._waiting = {}

    @contextmanager
    def priority(self, interactive, job_id):
        with self._condition:
            pending = self._waiting.setdefault(job_id, set())
            ticket = object()
            pending.add(ticket)
            if interactive:
                self._interactive_waiters += 1
            try:
                while ticket in pending and (self._busy or (not interactive and self._interactive_waiters)):
                    self._condition.wait()
                if ticket not in pending:
                    raise HTTPException(409, 'Đã dừng tạo âm thanh của yêu cầu.')
                self._busy = True
            finally:
                pending.discard(ticket)
                if not pending and self._waiting.get(job_id) is pending:
                    del self._waiting[job_id]
                if interactive:
                    self._interactive_waiters -= 1
                self._condition.notify_all()
        try:
            yield
        finally:
            with self._condition:
                self._busy = False
                self._condition.notify_all()

    @contextmanager
    def cleanup(self, job_id):
        # Cancel queued parts and wait for any active writer before deleting files.
        with self._condition:
            self._waiting.pop(job_id, set()).clear()
            self._condition.notify_all()
            while self._busy:
                self._condition.wait()
            yield
