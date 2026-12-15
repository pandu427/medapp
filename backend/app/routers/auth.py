import hashlib
import hmac
import logging
import secrets
import smtplib
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from urllib.error import HTTPError, URLError

from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from fastapi.responses import Response
from fastapi.security import OAuth2PasswordRequestForm
from jose import JWTError, jwt
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError
from sqlalchemy import update
from app.database import get_db
from app.models import User, PatientProfile, DoctorProfile, Role, Clinic, SuperAdmin, PasswordResetChallenge
from app.schemas import (AppEmail, LoginIn, TokenOut, UserOut, PatientCreate,
                         MobileUpdateIn, PasswordChangeIn, PasswordResetRequestIn,
                         PasswordResetVerifyIn, PasswordResetConfirmIn)
from app.security import ALGORITHM, verify_password, create_access_token, hash_password
from app.dependencies import get_authenticated_user
from app.core.config import settings
from app.sms import canonical_mobile, send_password_otp

router = APIRouter(prefix="/auth", tags=["Authentication"])
logger = logging.getLogger(__name__)

PROFILE_PHOTO_MAX_BYTES = 5 * 1024 * 1024
PROFILE_PHOTO_SIGNATURES = {
    "image/jpeg": lambda content: content.startswith(b"\xff\xd8\xff"),
    "image/png": lambda content: content.startswith(b"\x89PNG\r\n\x1a\n"),
    "image/webp": lambda content: content.startswith(b"RIFF") and content[8:12] == b"WEBP",
}

async def read_profile_photo(file: UploadFile) -> tuple[bytes, str]:
    if file.content_type not in PROFILE_PHOTO_SIGNATURES:
        raise HTTPException(status_code=415, detail="Choose a JPEG, PNG, or WebP image")
    content = await file.read(PROFILE_PHOTO_MAX_BYTES + 1)
    if len(content) > PROFILE_PHOTO_MAX_BYTES:
        raise HTTPException(status_code=413, detail="Profile photo must be 5 MB or smaller")
    if not PROFILE_PHOTO_SIGNATURES[file.content_type](content):
        raise HTTPException(status_code=415, detail="The selected file is not a valid image")
    return content, file.content_type

@router.get("/hospitals")
def public_hospitals(db: Session = Depends(get_db)):
    clinics = db.query(Clinic).filter(Clinic.is_active.is_(True)).order_by(Clinic.name.asc()).all()
    return [{"id": clinic.id, "name": clinic.name, "address": clinic.address,
             "admin_setup_available": not clinic.admin_setup_completed} for clinic in clinics]

class AdminSetupIn(BaseModel):
    full_name: str = Field(min_length=1, max_length=160)
    email: AppEmail
    password: str = Field(min_length=10)
    mobile: str = Field(min_length=7, max_length=30)
    hospital_id: int

class HospitalSelectionIn(BaseModel):
    hospital_id: int

class AdminPasswordResetRequest(BaseModel):
    email: AppEmail

class AdminPasswordResetIn(BaseModel):
    email: AppEmail
    code: str = Field(min_length=1, max_length=2000)
    new_password: str = Field(min_length=10)

def send_admin_reset_code(email: str, code: str):
    message = EmailMessage()
    message["Subject"] = "Clinic administrator password reset"
    message["From"] = settings.smtp_from_email
    message["To"] = email
    message.set_content(f"Your password reset code is:\n\n{code}\n\nIt expires in 15 minutes. If you did not request this, ignore this email.")
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as smtp:
        smtp.ehlo()
        if settings.smtp_starttls:
            smtp.starttls()
            smtp.ehlo()
        if settings.smtp_user:
            smtp.login(settings.smtp_user, settings.smtp_password)
        smtp.send_message(message)

def make_admin_reset_code(user: User) -> str:
    expires = datetime.now(timezone.utc) + timedelta(minutes=15)
    return jwt.encode({"sub": str(user.id), "purpose": "admin_password_reset", "pwd": user.password_hash, "exp": expires}, settings.secret_key, algorithm=ALGORITHM)

@router.post("/admin/password-reset/request")
def request_admin_password_reset(data: AdminPasswordResetRequest, db: Session = Depends(get_db)):
    # Keep the response generic so callers cannot discover registered admin emails.
    if not settings.smtp_host or not settings.smtp_from_email:
        raise HTTPException(status_code=503, detail="Admin email recovery is not configured. Contact your system administrator.")
    user = db.query(User).filter(User.email == data.email.lower(), User.is_active.is_(True),
                                 User.role == Role.CLINIC_ADMIN).first()
    if user:
        try:
            send_admin_reset_code(user.email, make_admin_reset_code(user))
        except (OSError, smtplib.SMTPException):
            raise HTTPException(status_code=503, detail="Password recovery email could not be sent. Contact your system administrator.")
    return {"message": "If an active administrator account matches that email, a recovery code has been sent."}

@router.post("/admin/password-reset/confirm")
def confirm_admin_password_reset(data: AdminPasswordResetIn, db: Session = Depends(get_db)):
    try:
        payload = jwt.decode(data.code, settings.secret_key, algorithms=[ALGORITHM])
        if payload.get("purpose") != "admin_password_reset":
            raise ValueError("Invalid token purpose")
        user_id = int(payload["sub"])
    except (JWTError, ValueError, KeyError, TypeError):
        raise HTTPException(status_code=400, detail="Recovery code is invalid or expired")
    user = db.query(User).filter(User.id == user_id, User.email == data.email.lower(),
                                 User.is_active.is_(True),
                                 User.role == Role.CLINIC_ADMIN).first()
    if not user:
        raise HTTPException(status_code=400, detail="Recovery code is invalid or expired")
    if payload.get("pwd") != user.password_hash:
        raise HTTPException(status_code=400, detail="Recovery code is invalid or expired")
    user.password_hash = hash_password(data.new_password)
    db.commit()
    return {"message": "Administrator password reset successfully. You can now sign in."}

def authenticate(db, email, password):
    user = db.query(User).filter(User.email == email.lower()).first()
    if not user or user.role == Role.SUPER_ADMIN or not verify_password(password, user.password_hash):
        return None
    return user

def matching_user_mobile(db: Session, user: User, mobile: str) -> str | None:
    requested = canonical_mobile(mobile)
    candidates = [user.mobile]
    if user.role == Role.PATIENT:
        profile = db.query(PatientProfile).filter_by(user_id=user.id).first()
        if profile:
            candidates.append(profile.mobile)
    if user.role == Role.DOCTOR:
        profile = db.query(DoctorProfile).filter_by(user_id=user.id).first()
        if profile:
            candidates.append(profile.mobile)
    for candidate in candidates:
        if not candidate:
            continue
        try:
            normalized = canonical_mobile(candidate)
        except ValueError:
            continue
        if hmac.compare_digest(normalized, requested):
            return normalized
    return None

def password_reset_digest(challenge_id: int, code: str) -> str:
    message = f"password-reset:{challenge_id}:{code}".encode()
    return hmac.new(settings.secret_key.encode(), message, hashlib.sha256).hexdigest()

def issue_password_reset_otp(db: Session, account_type: str, account_id: int, mobile: str) -> bool:
    now = datetime.utcnow()
    recent = db.query(PasswordResetChallenge).filter(
        PasswordResetChallenge.account_type == account_type,
        PasswordResetChallenge.account_id == account_id,
        PasswordResetChallenge.requested_at >= now - timedelta(hours=1),
    ).order_by(PasswordResetChallenge.requested_at.desc()).all()
    if len(recent) >= 5 or (recent and (now - recent[0].requested_at).total_seconds() < 60):
        return False

    db.query(PasswordResetChallenge).filter(
        PasswordResetChallenge.account_type == account_type,
        PasswordResetChallenge.account_id == account_id,
        PasswordResetChallenge.consumed.is_(False),
    ).update({PasswordResetChallenge.consumed: True}, synchronize_session=False)
    db.query(PasswordResetChallenge).filter(
        PasswordResetChallenge.account_type == account_type,
        PasswordResetChallenge.account_id == account_id,
        PasswordResetChallenge.requested_at < now - timedelta(days=1),
    ).delete(synchronize_session=False)

    code = f"{secrets.randbelow(900000) + 100000:06d}"
    challenge = PasswordResetChallenge(
        account_type=account_type,
        account_id=account_id,
        code_hash="",
        requested_at=now,
        expires_at=now + timedelta(minutes=10),
    )
    db.add(challenge)
    db.flush()
    challenge.code_hash = password_reset_digest(challenge.id, code)
    try:
        send_password_otp(mobile, code)
        db.commit()
    except (HTTPError, URLError, TimeoutError, ValueError, RuntimeError):
        db.rollback()
        logger.exception("Could not deliver a password recovery OTP")
        raise HTTPException(status_code=503, detail="Password recovery SMS could not be sent. Please try again later.")
    return True

def validate_reset_challenge(db: Session, account_type: str, account_id: int, code: str) -> PasswordResetChallenge:
    challenge = db.query(PasswordResetChallenge).filter(
        PasswordResetChallenge.account_type == account_type,
        PasswordResetChallenge.account_id == account_id,
        PasswordResetChallenge.consumed.is_(False),
    ).order_by(PasswordResetChallenge.requested_at.desc()).first()
    if not challenge or challenge.expires_at <= datetime.utcnow() or challenge.attempts >= 5:
        raise HTTPException(status_code=400, detail="Recovery code is invalid or expired")
    if not hmac.compare_digest(challenge.code_hash, password_reset_digest(challenge.id, code)):
        challenge.attempts += 1
        if challenge.attempts >= 5:
            challenge.consumed = True
        db.commit()
        raise HTTPException(status_code=400, detail="Recovery code is invalid or expired")
    return challenge

def issue_password_reset_token(account_type: str, account_id: int, challenge_id: int) -> str:
    expires = datetime.now(timezone.utc) + timedelta(minutes=10)
    return jwt.encode({
        "purpose": "password_reset",
        "account_type": account_type,
        "account_id": account_id,
        "challenge_id": challenge_id,
        "exp": expires,
    }, settings.secret_key, algorithm=ALGORITHM)

def verified_reset_challenge(db: Session, reset_token: str, account_type: str):
    try:
        payload = jwt.decode(reset_token, settings.secret_key, algorithms=[ALGORITHM])
        if payload.get("purpose") != "password_reset" or payload.get("account_type") != account_type:
            raise ValueError("Invalid token purpose")
        account_id = int(payload["account_id"])
        challenge_id = int(payload["challenge_id"])
    except (JWTError, ValueError, KeyError, TypeError):
        raise HTTPException(status_code=400, detail="Recovery session is invalid or expired")
    challenge = db.query(PasswordResetChallenge).filter(
        PasswordResetChallenge.id == challenge_id,
        PasswordResetChallenge.account_type == account_type,
        PasswordResetChallenge.account_id == account_id,
        PasswordResetChallenge.verified.is_(True),
        PasswordResetChallenge.consumed.is_(False),
        PasswordResetChallenge.expires_at > datetime.utcnow(),
    ).first()
    if not challenge:
        raise HTTPException(status_code=400, detail="Recovery session is invalid or expired")
    return account_id, challenge

def invalidate_password_reset_challenges(db: Session, account_type: str, account_id: int) -> None:
    db.query(PasswordResetChallenge).filter(
        PasswordResetChallenge.account_type == account_type,
        PasswordResetChallenge.account_id == account_id,
        PasswordResetChallenge.consumed.is_(False),
    ).update({PasswordResetChallenge.consumed: True}, synchronize_session=False)

def sms_recovery_ready() -> bool:
    return bool(settings.sms_enabled and settings.twilio_account_sid and
                settings.twilio_auth_token and settings.twilio_from_number)

@router.post("/password/change")
def change_password(data: PasswordChangeIn, db: Session = Depends(get_db),
                    user: User = Depends(get_authenticated_user)):
    if not verify_password(data.current_password, user.password_hash):
        raise HTTPException(status_code=400, detail="Current password is incorrect")
    if verify_password(data.new_password, user.password_hash):
        raise HTTPException(status_code=422, detail="Choose a new password different from your current password")
    user.password_hash = hash_password(data.new_password)
    invalidate_password_reset_challenges(db, "USER", user.id)
    db.commit()
    return {"message": "Password changed successfully."}

@router.patch("/me/mobile")
def update_mobile(data: MobileUpdateIn, db: Session = Depends(get_db),
                  user: User = Depends(get_authenticated_user)):
    if not verify_password(data.current_password, user.password_hash):
        raise HTTPException(status_code=400, detail="Current password is incorrect")
    try:
        mobile = canonical_mobile(data.mobile)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    invalidate_password_reset_challenges(db, "USER", user.id)
    user.mobile = mobile
    if user.role == Role.PATIENT:
        profile = db.query(PatientProfile).filter_by(user_id=user.id).first()
        if profile:
            profile.mobile = mobile
    if user.role == Role.DOCTOR:
        profile = db.query(DoctorProfile).filter_by(user_id=user.id).first()
        if profile:
            profile.mobile = mobile
    db.commit()
    return {"mobile": user.mobile}

@router.post("/me/photo")
async def update_profile_photo(file: UploadFile = File(...),
                               db: Session = Depends(get_db),
                               user: User = Depends(get_authenticated_user)):
    photo, content_type = await read_profile_photo(file)
    user.profile_photo = photo
    user.profile_photo_type = content_type
    db.commit()
    return {"message": "Profile photo updated."}

@router.get("/me/photo")
def get_profile_photo(user: User = Depends(get_authenticated_user)):
    if not user.profile_photo or not user.profile_photo_type:
        raise HTTPException(status_code=404, detail="No profile photo has been uploaded")
    return Response(
        content=user.profile_photo,
        media_type=user.profile_photo_type,
        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
    )

@router.post("/password-reset/request")
def request_password_reset(data: PasswordResetRequestIn, db: Session = Depends(get_db)):
    if not sms_recovery_ready():
        raise HTTPException(status_code=503, detail="SMS password recovery is not configured. Contact your system administrator.")
    try:
        canonical_mobile(data.mobile)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    user = db.query(User).filter(
        User.email == data.email.lower(),
        User.is_active.is_(True),
        User.role != Role.SUPER_ADMIN,
    ).first()
    mobile = matching_user_mobile(db, user, data.mobile) if user else None
    if user and mobile:
        issue_password_reset_otp(db, "USER", user.id, mobile)
    return {"message": "If an active account matches that email and mobile number, a recovery code has been sent."}

@router.post("/password-reset/verify")
def verify_password_reset(data: PasswordResetVerifyIn, db: Session = Depends(get_db)):
    try:
        canonical_mobile(data.mobile)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    user = db.query(User).filter(
        User.email == data.email.lower(),
        User.is_active.is_(True),
        User.role != Role.SUPER_ADMIN,
    ).first()
    mobile = matching_user_mobile(db, user, data.mobile) if user else None
    if not user or not mobile:
        raise HTTPException(status_code=400, detail="Recovery code is invalid or expired")
    challenge = validate_reset_challenge(db, "USER", user.id, data.code)
    challenge.verified = True
    challenge.code_hash = ""
    db.commit()
    return {"reset_token": issue_password_reset_token("USER", user.id, challenge.id)}

@router.post("/password-reset/confirm")
def confirm_password_reset(data: PasswordResetConfirmIn, db: Session = Depends(get_db)):
    account_id, challenge = verified_reset_challenge(db, data.reset_token, "USER")
    user = db.query(User).filter(User.id == account_id, User.is_active.is_(True),
                                 User.role != Role.SUPER_ADMIN).first()
    if not user:
        raise HTTPException(status_code=400, detail="Recovery session is invalid or expired")
    if verify_password(data.new_password, user.password_hash):
        raise HTTPException(status_code=422, detail="Choose a new password different from your current password")
    user.password_hash = hash_password(data.new_password)
    invalidate_password_reset_challenges(db, "USER", user.id)
    db.commit()
    return {"message": "Password reset successfully. You can now sign in."}

@router.post("/login", response_model=TokenOut)
def login(data: LoginIn, db: Session = Depends(get_db)):
    user = authenticate(db, data.email, data.password)
    if not user or not user.is_active:
        raise HTTPException(status_code=401, detail="Incorrect email or password")
    if user.clinic_id is None and user.role != Role.PATIENT:
        raise HTTPException(status_code=401, detail="Incorrect email or password")
    hospital = None
    if user.clinic_id is not None:
        hospital = db.query(Clinic).filter(Clinic.id == user.clinic_id,
                                           Clinic.is_active.is_(True)).first()
    if user.clinic_id is not None and not hospital:
        raise HTTPException(status_code=401, detail="Incorrect email or password")
    return {"access_token": create_access_token(str(user.id)), "user": user}

@router.post("/register", response_model=TokenOut)
def register_patient(data: PatientCreate, db: Session = Depends(get_db)):
    email = data.email.lower()
    if db.query(User).filter(User.email.ilike(email)).first():
        raise HTTPException(status_code=409, detail="An account already exists for this email")
    try:
        mobile = canonical_mobile(data.mobile)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    user = User(full_name=data.full_name.strip(), email=email,
                password_hash=hash_password(data.password), role=Role.PATIENT,
                clinic_id=None, mobile=mobile)
    db.add(user)
    db.flush()
    db.add(PatientProfile(user_id=user.id, mobile=mobile, age=data.age,
                          blood_group=data.blood_group, height_cm=data.height_cm,
                          weight_kg=data.weight_kg, systolic_bp=data.systolic_bp,
                          diastolic_bp=data.diastolic_bp))
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(status_code=409, detail="An account already exists for this email") from error
    db.refresh(user)
    return {"access_token": create_access_token(str(user.id)), "user": user}

@router.post("/select-hospital", response_model=UserOut)
def select_hospital(data: HospitalSelectionIn, db: Session = Depends(get_db),
                    user=Depends(get_authenticated_user)):
    if user.role != Role.PATIENT:
        raise HTTPException(status_code=403, detail="Patient account required")
    hospital = db.query(Clinic).filter(Clinic.id == data.hospital_id,
                                       Clinic.is_active.is_(True)).first()
    if not hospital:
        raise HTTPException(status_code=404, detail="Hospital not found or inactive")
    if user.clinic_id != hospital.id:
        db.execute(update(User).where(User.id == user.id).values(clinic_id=hospital.id))
        db.commit()
        db.refresh(user)
    return {"id": user.id, "full_name": user.full_name, "email": user.email,
            "role": user.role, "clinic_id": user.clinic_id, "clinic_name": hospital.name,
            "mobile": user.mobile}

@router.get("/setup-status")
def setup_status(db: Session = Depends(get_db)):
    available_hospitals = db.query(Clinic.id).filter(
        Clinic.is_active.is_(True), Clinic.admin_setup_completed.is_(False)).count()
    return {"setup_available": available_hospitals > 0}

@router.post("/setup-admin", response_model=TokenOut)
def setup_admin(data: AdminSetupIn, db: Session = Depends(get_db)):
    """Allow one public first-admin claim for each active hospital."""
    try:
        mobile = canonical_mobile(data.mobile)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    clinic = db.query(Clinic).filter(Clinic.id == data.hospital_id,
                                     Clinic.is_active.is_(True)).first()
    if not clinic:
        raise HTTPException(status_code=404, detail="Active hospital not found")
    if clinic.admin_setup_completed or db.query(User.id).filter(
            User.clinic_id == clinic.id, User.role == Role.CLINIC_ADMIN).first():
        raise HTTPException(status_code=409, detail="This hospital already has an administrator")
    claim = db.execute(update(Clinic).where(
        Clinic.id == clinic.id, Clinic.is_active.is_(True),
        Clinic.admin_setup_completed.is_(False)
    ).values(admin_setup_completed=True))
    if claim.rowcount != 1:
        db.rollback()
        raise HTTPException(status_code=409, detail="This hospital setup has already been claimed")
    user = User(full_name=data.full_name.strip(), email=data.email.lower(),
                password_hash=hash_password(data.password), role=Role.CLINIC_ADMIN,
                clinic_id=clinic.id, mobile=mobile)
    db.add(user)
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(status_code=409, detail="Clinic setup is already complete") from error
    db.refresh(user)
    return {"access_token": create_access_token(str(user.id)), "user": user}

@router.get("/me", response_model=UserOut)
def me(user=Depends(get_authenticated_user), db: Session = Depends(get_db)):
    clinic = db.query(Clinic).filter(Clinic.id == user.clinic_id).first()
    return {"id": user.id, "full_name": user.full_name, "email": user.email,
            "role": user.role, "clinic_id": user.clinic_id,
            "clinic_name": clinic.name if clinic else None, "mobile": user.mobile}
