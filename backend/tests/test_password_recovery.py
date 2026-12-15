from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.models import PatientProfile, Role, User
from app.routers import auth
from app.security import hash_password, verify_password


def build_client(monkeypatch):
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    test_session = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    db = test_session()
    user = User(
        full_name="Test Patient",
        email="patient@example.com",
        password_hash=hash_password("temporary-password"),
        role=Role.PATIENT,
        mobile="+919876543210",
    )
    db.add(user)
    db.flush()
    db.add(PatientProfile(user_id=user.id, mobile=user.mobile))
    db.commit()

    app = FastAPI()
    app.include_router(auth.router, prefix="/api/v1")

    def override_db():
        yield db

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[auth.get_authenticated_user] = lambda: user
    sent_codes = []
    monkeypatch.setattr(auth, "sms_recovery_ready", lambda: True)
    monkeypatch.setattr(auth, "send_password_otp", lambda mobile, code: sent_codes.append((mobile, code)))
    return TestClient(app), db, user, sent_codes, engine


def test_mobile_otp_requires_verification_and_resets_password_once(monkeypatch):
    client, db, user, sent_codes, engine = build_client(monkeypatch)
    response = client.post("/api/v1/auth/password-reset/request", json={
        "email": user.email,
        "mobile": user.mobile,
    })
    assert response.status_code == 200
    assert response.json()["message"].startswith("If an active account")
    assert len(sent_codes) == 1

    code = sent_codes[0][1]
    unverified_reset = client.post("/api/v1/auth/password-reset/confirm", json={
        "email": user.email,
        "mobile": user.mobile,
        "code": code,
        "new_password": "a-new-secure-password",
    })
    assert unverified_reset.status_code == 422

    verification = client.post("/api/v1/auth/password-reset/verify", json={
        "email": user.email,
        "mobile": user.mobile,
        "code": code,
    })
    assert verification.status_code == 200
    reset_token = verification.json()["reset_token"]
    reset = client.post("/api/v1/auth/password-reset/confirm", json={
        "reset_token": reset_token,
        "new_password": "a-new-secure-password",
    })
    assert reset.status_code == 200
    db.refresh(user)
    assert verify_password("a-new-secure-password", user.password_hash)

    reused = client.post("/api/v1/auth/password-reset/confirm", json={
        "reset_token": reset_token,
        "new_password": "another-secure-password",
    })
    assert reused.status_code == 400
    db.close()
    engine.dispose()

def test_password_change_invalidates_verified_reset_token(monkeypatch):
    client, db, user, sent_codes, engine = build_client(monkeypatch)
    client.post("/api/v1/auth/password-reset/request", json={
        "email": user.email,
        "mobile": user.mobile,
    })
    verification = client.post("/api/v1/auth/password-reset/verify", json={
        "email": user.email,
        "mobile": user.mobile,
        "code": sent_codes[0][1],
    })
    assert verification.status_code == 200

    changed = client.post("/api/v1/auth/password/change", json={
        "current_password": "temporary-password",
        "new_password": "a-new-secure-password",
    })
    assert changed.status_code == 200
    reset = client.post("/api/v1/auth/password-reset/confirm", json={
        "reset_token": verification.json()["reset_token"],
        "new_password": "another-secure-password",
    })
    assert reset.status_code == 400
    db.close()
    engine.dispose()

def test_signed_in_user_can_replace_temporary_password(monkeypatch):
    client, db, user, _, engine = build_client(monkeypatch)
    response = client.post("/api/v1/auth/password/change", json={
        "current_password": "temporary-password",
        "new_password": "a-new-secure-password",
    })
    assert response.status_code == 200
    db.refresh(user)
    assert verify_password("a-new-secure-password", user.password_hash)
    db.close()
    engine.dispose()


def test_profile_photo_upload_validates_and_returns_image(monkeypatch):
    client, db, user, _, engine = build_client(monkeypatch)
    photo = b"\x89PNG\r\n\x1a\nprofile-image"
    uploaded = client.post(
        "/api/v1/auth/me/photo",
        files={"file": ("profile.png", photo, "image/png")},
    )
    assert uploaded.status_code == 200

    retrieved = client.get("/api/v1/auth/me/photo")
    assert retrieved.status_code == 200
    assert retrieved.content == photo
    assert retrieved.headers["content-type"] == "image/png"

    invalid = client.post(
        "/api/v1/auth/me/photo",
        files={"file": ("not-image.png", b"not an image", "image/png")},
    )
    assert invalid.status_code == 415
    db.close()
    engine.dispose()
