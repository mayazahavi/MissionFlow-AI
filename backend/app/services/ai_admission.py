from collections.abc import Iterator
from contextlib import contextmanager
from threading import Lock

from fastapi import HTTPException


class AIAdmission:
    """Limit concurrent AI and solver workflows for a single API process."""

    def __init__(self, maximum: int):
        self._maximum = maximum
        self._active: set[str] = set()
        self._lock = Lock()

    @contextmanager
    def claim(self, manager_id: str) -> Iterator[None]:
        with self._lock:
            if manager_id in self._active or len(self._active) >= self._maximum:
                raise HTTPException(
                    429,
                    headers={"Retry-After": "2"},
                    detail={
                        "code": "AI_WORKFLOW_BUSY",
                        "message": "AI is busy. Wait a moment and try again.",
                    },
                )
            self._active.add(manager_id)
        try:
            yield
        finally:
            with self._lock:
                self._active.remove(manager_id)
