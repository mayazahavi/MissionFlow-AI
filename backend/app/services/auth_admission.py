from collections import deque
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from math import ceil
from threading import BoundedSemaphore, Lock
from time import monotonic
from typing import Literal

from fastapi import HTTPException

from app.config import Settings

AuthOperation = Literal["login", "register"]


class AuthAdmission:
    """Bound password work and admissions within one API process."""

    def __init__(self, settings: Settings, clock: Callable[[], float] = monotonic):
        self._clock = clock
        self._window = settings.auth_attempt_window_seconds
        self._limits = {
            "login": settings.auth_login_limits,
            "register": settings.auth_registration_limits,
        }
        self._attempts: dict[AuthOperation, deque[tuple[float, str, str]]] = {
            "login": deque(),
            "register": deque(),
        }
        self._lock = Lock()
        self._slots = BoundedSemaphore(settings.auth_max_concurrent_hashes)

    @staticmethod
    def _limited(retry_after: int) -> HTTPException:
        return HTTPException(
            status_code=429,
            headers={"Retry-After": str(retry_after)},
            detail={
                "code": "AUTH_RATE_LIMIT",
                "message": "Too many authentication requests. Try again shortly.",
            },
        )

    @contextmanager
    def admit(self, operation: AuthOperation, account: str, host: str) -> Iterator[None]:
        if not self._slots.acquire(blocking=False):
            raise self._limited(1)
        try:
            with self._lock:
                now = self._clock()
                history = self._attempts[operation]
                while history and history[0][0] <= now - self._window:
                    history.popleft()
                buckets = (
                    [time for time, email, _ in history if email == account],
                    [time for time, _, client in history if client == host],
                    [time for time, _, _ in history],
                )
                blocked_until = [
                    times[0] + self._window
                    for times, cap in zip(buckets, self._limits[operation], strict=True)
                    if len(times) >= cap
                ]
                if blocked_until:
                    raise self._limited(max(1, ceil(max(blocked_until) - now)))
                history.append((now, account, host))
            yield
        finally:
            self._slots.release()
