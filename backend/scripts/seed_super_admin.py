"""Create or update a Super Admin from deployment environment variables.

Run from backend/: python -m scripts.seed_super_admin
Required: SUPER_ADMIN_NAME, SUPER_ADMIN_EMAIL, SUPER_ADMIN_PASSWORD.
"""
from sqlalchemy.exc import IntegrityError
from sqlalchemy import inspect, text

from app.database import Base, engine, SessionLocal
from app.models import SuperAdmin
from app.security import hash_password
from app.core.config import settings


def main():
    name = settings.super_admin_name.strip()
    email = settings.super_admin_email.strip().lower()
    password = settings.super_admin_password
    if not name or not email or len(password) < 12:
        raise SystemExit("Set SUPER_ADMIN_NAME, SUPER_ADMIN_EMAIL, and SUPER_ADMIN_PASSWORD (at least 12 characters).")
    Base.metadata.create_all(bind=engine)
    if "mobile" not in {column["name"] for column in inspect(engine).get_columns("super_admins")}:
        with engine.begin() as connection:
            connection.execute(text("ALTER TABLE super_admins ADD COLUMN mobile VARCHAR(30) NOT NULL DEFAULT ''"))
    with SessionLocal() as db:
        admin = db.query(SuperAdmin).filter(SuperAdmin.email == email).first()
        if admin:
            admin.name = name
            admin.password_hash = hash_password(password)
            admin.role = "SUPER_ADMIN"
        else:
            db.add(SuperAdmin(name=name, email=email, password_hash=hash_password(password), role="SUPER_ADMIN"))
        try:
            db.commit()
        except IntegrityError as error:
            db.rollback()
            raise SystemExit("Could not seed Super Admin; check database constraints.") from error
    print(f"Super Admin credentials seeded for {email}.")


if __name__ == "__main__":
    main()
