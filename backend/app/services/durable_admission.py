"""Transactionally reserve shared PostgreSQL limits before expensive work."""

from __future__ import annotations

import hashlib
import hmac
import logging
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import UTC, datetime, time, timedelta
from math import ceil
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from sqlalchemy import delete, func, select, text
from sqlalchemy.engine import Engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker

from app.config import Settings
from app.models import AIControl, OperationalAttempt, OperationalLease

logger = logging.getLogger("missionflow.admission")
ai_manager_id: ContextVar[str | None] = ContextVar("ai_manager_id", default=None)
PACIFIC = ZoneInfo("America/Los_Angeles")
_AI_LOCK = 761400702
_AUTH_LOCK = 761400703


class AdmissionDenied(RuntimeError):
    def __init__(self, code: str, message: str, retry_after: int | None = None):
        super().__init__(message)
        self.code = code
        self.retry_after = retry_after

    def as_http(self) -> HTTPException:
        return HTTPException(
            429 if self.retry_after is not None else 503,
            detail={"code": self.code, "message": str(self)},
            headers={"Retry-After": str(self.retry_after)} if self.retry_after else None,
        )


class DurableAdmission:
    def __init__(self, engine: Engine, settings: Settings):
        if engine.dialect.name != "postgresql":
            raise ValueError("Durable admission requires PostgreSQL")
        self.sessions = sessionmaker(bind=engine, expire_on_commit=False)
        self.settings = settings

    @contextmanager
    def _transaction(self, lock: int) -> Iterator[tuple[Session, datetime]]:
        # This transaction owns a dedicated session separate from the request's
        # domain write; the charge survives domain rollback or process restart.
        try:
            with self.sessions.begin() as db:
                # Read the database clock after acquiring the lock. The next
                # statement then sees the preceding holder's committed charges.
                now = db.scalar(
                    text("SELECT clock_timestamp() FROM pg_advisory_xact_lock(:key)"),
                    {"key": lock},
                ).astimezone(UTC)
                yield db, now
        except SQLAlchemyError:
            logger.warning("durable_admission_unavailable")
            raise AdmissionDenied("ADMISSION_UNAVAILABLE", "Please retry shortly.") from None

    def _require_ai(self, db: Session) -> None:
        if not self.settings.ai_dispatch_enabled or (
            self.settings.environment == "production"
            and not db.scalar(select(AIControl.enabled).where(AIControl.id == "global"))
        ):
            raise AdmissionDenied(
                "AI_DISABLED", "AI is temporarily disabled. Manual tools remain available."
            )

    def set_ai_enabled(self, enabled: bool) -> None:
        with self._transaction(_AI_LOCK) as (db, _):
            control = db.get(AIControl, "global")
            if control is None:
                db.add(AIControl(id="global", enabled=enabled))
            else:
                control.enabled = enabled

    def consume_ai(self, manager_id: str, input_estimate: int) -> None:
        s = self.settings
        if type(input_estimate) is not int or input_estimate < 0:
            raise ValueError("Input quota estimates must be nonnegative integers.")
        if input_estimate > s.ai_input_tokens_per_minute:
            raise AdmissionDenied(
                "AI_INPUT_LIMIT", "The request is too large for the configured input quota."
            )
        with self._transaction(_AI_LOCK) as (db, now):
            self._require_ai(db)
            local = now.astimezone(PACIFIC)
            day_start = datetime.combine(local.date(), time.min, PACIFIC).astimezone(UTC)
            midnight = datetime.combine(
                local.date() + timedelta(days=1), time.min, PACIFIC
            ).astimezone(UTC)
            minute_start = now - timedelta(seconds=60)
            expired = delete(OperationalAttempt).where(
                OperationalAttempt.scope == "ai",
                OperationalAttempt.occurred_at < min(day_start, minute_start),
            ).cte()
            daily = (
                select(func.count(), func.count().filter(OperationalAttempt.actor == manager_id))
                .select_from(OperationalAttempt)
                .where(
                    OperationalAttempt.scope == "ai", OperationalAttempt.occurred_at >= day_start
                )
                .add_cte(expired)
            )
            total, per_manager = db.execute(daily).one()
            if (
                total >= s.ai_requests_per_day
                or per_manager >= s.ai_requests_per_manager_per_day
            ):
                raise AdmissionDenied(
                    "AI_QUOTA",
                    "MissionFlow reached its daily AI quota.",
                    max(1, ceil((midnight - now).total_seconds())),
                )
            minute = list(
                db.scalars(
                    select(OperationalAttempt)
                    .where(
                        OperationalAttempt.scope == "ai",
                        OperationalAttempt.occurred_at > minute_start,
                    )
                    .order_by(OperationalAttempt.occurred_at)
                )
            )
            retry_after = 0
            if len(minute) >= s.ai_requests_per_minute:
                oldest = minute[len(minute) - s.ai_requests_per_minute]
                retry_after = ceil((oldest.occurred_at - minute_start).total_seconds())
            units = input_estimate + sum(row.units for row in minute)
            for row in minute:
                if units <= s.ai_input_tokens_per_minute:
                    break
                units -= row.units
                retry_after = max(
                    retry_after, ceil((row.occurred_at - minute_start).total_seconds())
                )
            if retry_after:
                raise AdmissionDenied(
                    "AI_RATE_LIMIT",
                    "MissionFlow reached its per-minute AI rate limit. Try again shortly.",
                    retry_after,
                )
            db.add(
                OperationalAttempt(
                    scope="ai", actor=manager_id, units=input_estimate, occurred_at=now
                )
            )

    def _live_leases(self, db: Session, scope: str, now: datetime) -> list[OperationalLease]:
        # PostgreSQL reads the same snapshot for the CTE and its parent SELECT.
        # Apply the expiry predicate explicitly to both.
        expired = delete(OperationalLease).where(
            OperationalLease.scope == scope, OperationalLease.expires_at <= now
        ).cte()
        live = (
            select(OperationalLease)
            .where(OperationalLease.scope == scope, OperationalLease.expires_at > now)
            .add_cte(expired)
        )
        return list(db.scalars(live))

    def _make_lease(self, db: Session, scope: str, actor: str, now: datetime) -> str:
        # Provider workflow deadlines are at most 100 seconds. The additional
        # margin covers connection/cleanup time before a crashed lease recovers.
        lease = OperationalLease(scope=scope, actor=actor, expires_at=now + timedelta(seconds=180))
        db.add(lease)
        db.flush()
        return lease.id

    def _release(self, lease: str) -> None:
        try:
            # Only the holder can release this unique lease. A concurrent
            # reservation can still see it, which conservatively counts it.
            with self.sessions.begin() as db:
                db.execute(delete(OperationalLease).where(OperationalLease.id == lease))
        except SQLAlchemyError:
            # A lost connection cannot clear another caller's claim. Expiry
            # recovers the exact lease and existing charges remain durable.
            logger.warning("durable_lease_release_deferred")

    @contextmanager
    def claim(self, manager_id: str) -> Iterator[None]:
        try:
            with self._transaction(_AI_LOCK) as (db, now):
                self._require_ai(db)
                active = self._live_leases(db, "workflow", now)
                if len(active) >= self.settings.ai_max_concurrent_workflows or any(
                    row.actor == manager_id for row in active
                ):
                    raise AdmissionDenied(
                        "AI_WORKFLOW_BUSY", "AI is busy. Wait a moment and try again.", 2
                    )
                lease = self._make_lease(db, "workflow", manager_id, now)
        except AdmissionDenied as exc:
            raise exc.as_http() from None
        try:
            yield
        finally:
            self._release(lease)

    def _digest(self, value: str) -> str:
        return hmac.new(
            self.settings.jwt_secret.encode(), value.encode(), hashlib.sha256
        ).hexdigest()

    @contextmanager
    def admit(self, operation: str, account: str, host: str) -> Iterator[None]:
        s = self.settings
        actor, client = self._digest(account), self._digest(host)
        caps = s.auth_login_limits if operation == "login" else s.auth_registration_limits
        try:
            with self._transaction(_AUTH_LOCK) as (db, now):
                active = self._live_leases(db, "auth", now)
                if len(active) >= s.auth_max_concurrent_hashes:
                    raise AdmissionDenied(
                        "AUTH_RATE_LIMIT", "Too many authentication requests. Try again shortly.", 1
                    )
                boundary = now - timedelta(seconds=s.auth_attempt_window_seconds)
                expired = delete(OperationalAttempt).where(
                    OperationalAttempt.scope.in_(("login", "register")),
                    OperationalAttempt.occurred_at <= boundary,
                ).cte()
                rows = list(
                    db.scalars(
                        select(OperationalAttempt)
                        .where(
                            OperationalAttempt.scope == operation,
                            OperationalAttempt.occurred_at > boundary,
                        )
                        .order_by(OperationalAttempt.occurred_at)
                        .add_cte(expired)
                    )
                )
                buckets = (
                    [r for r in rows if r.actor == actor],
                    [r for r in rows if r.client == client],
                    rows,
                )
                remaining = [
                    ceil((bucket[len(bucket) - cap].occurred_at - boundary).total_seconds())
                    for bucket, cap in zip(buckets, caps, strict=True)
                    if len(bucket) >= cap
                ]
                if remaining:
                    raise AdmissionDenied(
                        "AUTH_RATE_LIMIT",
                        "Too many authentication requests. Try again shortly.",
                        max(1, max(remaining)),
                    )
                db.add(
                    OperationalAttempt(
                        scope=operation, actor=actor, client=client, units=0, occurred_at=now
                    )
                )
                lease = self._make_lease(db, "auth", actor, now)
        except AdmissionDenied as exc:
            raise exc.as_http() from None
        try:
            yield
        finally:
            self._release(lease)
