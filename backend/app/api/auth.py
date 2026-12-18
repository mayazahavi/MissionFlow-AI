from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.config import get_settings
from app.dependencies import CurrentUser, DBSession
from app.models import User, UserRole
from app.schemas import LoginRequest, RegisterRequest, Token, UserRead
from app.security import (
    create_access_token, hash_password, unavailable_account_hash, verify_password,
)

router = APIRouter(prefix="/auth", tags=["authentication"])


@router.post("/login", response_model=Token)
def login(payload: LoginRequest, db: DBSession, request: Request) -> Token:
    email = payload.email.lower()
    host = request.client.host if request.client else "unknown"
    with request.app.state.auth_admission.admit("login", email, host):
        user = db.scalar(select(User).where(User.email == email))
        usable = user is not None and user.is_active
        matched = verify_password(
            payload.password, user.password_hash if usable else unavailable_account_hash()
        )
    if not usable or not matched:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid email or password"
        )
    settings = get_settings()
    return Token(
        access_token=create_access_token(subject=user.id, role=user.role.value, settings=settings),
        user=UserRead.model_validate(user),
    )


@router.get("/me", response_model=UserRead)
def me(user: CurrentUser) -> UserRead:
    return UserRead.model_validate(user)


@router.post("/register", response_model=Token, status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest, db: DBSession, request: Request) -> Token:
    email = payload.email.lower()
    host = request.client.host if request.client else "unknown"
    with request.app.state.auth_admission.admit("register", email, host):
        hashed_password = hash_password(payload.password)
    user = User(
        email=email,
        full_name=payload.full_name,
        password_hash=hashed_password,
        role=UserRole.MANAGER,
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            409, detail={"code": "ACCOUNT_EXISTS", "message": "This email is already registered."}
        ) from exc
    return Token(
        access_token=create_access_token(
            subject=user.id, role=user.role.value, settings=get_settings()
        ),
        user=UserRead.model_validate(user),
    )
