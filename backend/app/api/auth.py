from __future__ import annotations

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.config import get_settings
from app.dependencies import CurrentUser, DBSession
from app.models import User, UserRole
from app.schemas import LoginRequest, RegisterRequest, Token, UserRead
from app.security import create_access_token, hash_password, verify_password

router = APIRouter(prefix="/auth", tags=["authentication"])


@router.post("/login", response_model=Token)
def login(payload: LoginRequest, db: DBSession) -> Token:
    user = db.scalar(select(User).where(User.email == payload.email.lower()))
    if (
        user is None
        or not user.is_active
        or not verify_password(payload.password, user.password_hash)
    ):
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
def register(payload: RegisterRequest, db: DBSession) -> Token:
    user = User(
        email=payload.email.lower(),
        full_name=payload.full_name,
        password_hash=hash_password(payload.password),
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
