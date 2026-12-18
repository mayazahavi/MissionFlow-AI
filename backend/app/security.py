from __future__ import annotations

from datetime import UTC, datetime, timedelta
from functools import lru_cache
from secrets import token_urlsafe

import jwt
from pwdlib import PasswordHash

from app.config import Settings

password_hash = PasswordHash.recommended()


def hash_password(password: str) -> str:
    return password_hash.hash(password)


def verify_password(password: str, hashed_password: str) -> bool:
    return password_hash.verify(password, hashed_password)


@lru_cache(maxsize=1)
def unavailable_account_hash() -> str:
    return hash_password(token_urlsafe(32))


def create_access_token(*, subject: str, role: str, settings: Settings) -> str:
    now = datetime.now(UTC)
    payload = {
        "sub": subject,
        "role": role,
        "iat": now,
        "exp": now + timedelta(minutes=settings.access_token_minutes),
        "aud": "missionflow-web",
        "iss": "missionflow-api",
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def decode_access_token(token: str, settings: Settings) -> dict[str, object]:
    payload = jwt.decode(
        token,
        settings.jwt_secret,
        algorithms=[settings.jwt_algorithm],
        audience="missionflow-web",
        issuer="missionflow-api",
        options={"require": ["sub", "iat", "exp", "iss", "aud"]},
    )
    if (
        not isinstance(payload["sub"], str)
        or not payload["sub"]
        or type(payload["iat"]) is not int
        or type(payload["exp"]) is not int
        or payload["exp"] <= payload["iat"]
    ):
        raise jwt.InvalidTokenError("Invalid access-token claims")
    return payload
