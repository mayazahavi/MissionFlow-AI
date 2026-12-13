from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import SessionLocal
from app.models import User, UserRole
from app.security import hash_password


def bootstrap_admin(db: Session, settings: Settings) -> bool:
    """Create the first manager from deployment secrets, once and idempotently."""
    if not settings.bootstrap_admin_email or not settings.bootstrap_admin_password:
        return False

    email = settings.bootstrap_admin_email.strip().lower()
    existing = db.scalar(select(User).where(User.email == email))
    if existing:
        if existing.role != UserRole.MANAGER:
            raise RuntimeError("Bootstrap email already belongs to a non-manager account")
        return False

    db.add(
        User(
            email=email,
            full_name=settings.bootstrap_admin_name.strip() or "MissionFlow Administrator",
            password_hash=hash_password(settings.bootstrap_admin_password),
            role=UserRole.MANAGER,
            is_active=True,
        )
    )
    db.commit()
    return True


def main() -> None:
    settings = get_settings()
    with SessionLocal() as db:
        created = bootstrap_admin(db, settings)
    print("Initial manager created." if created else "Initial manager already exists or is unset.")


if __name__ == "__main__":
    main()
