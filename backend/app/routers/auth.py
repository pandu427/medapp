from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import OAuth2PasswordRequestForm
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError
from sqlalchemy import update
from app.database import get_db
from app.models import User, PatientProfile, Role, Clinic
from app.schemas import AppEmail, LoginIn, TokenOut, UserOut, PatientCreate
from app.security import verify_password, create_access_token, hash_password
from app.dependencies import get_current_user
from app.core.config import settings

router = APIRouter(prefix="/auth", tags=["Authentication"])

@router.get("/hospitals")
def public_hospitals(db: Session = Depends(get_db)):
    clinics = db.query(Clinic).filter(Clinic.is_active.is_(True)).order_by(Clinic.name.asc()).all()
    return [{"id": clinic.id, "name": clinic.name, "address": clinic.address,
             "admin_setup_available": not clinic.admin_setup_completed} for clinic in clinics]

class AdminSetupIn(BaseModel):
    full_name: str = Field(min_length=1, max_length=160)
    email: AppEmail
    password: str = Field(min_length=10)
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

@router.post("/login", response_model=TokenOut)
def login(data: LoginIn, db: Session = Depends(get_db)):
    user = authenticate(db, data.email, data.password)
    if not user or not user.is_active:
        raise HTTPException(status_code=401, detail="Incorrect email or password")
    hospital = db.query(Clinic).filter(Clinic.id == user.clinic_id, Clinic.is_active.is_(True)).first()
    if not hospital:
        raise HTTPException(status_code=401, detail="Incorrect email or password")
    return {"access_token": create_access_token(str(user.id)), "user": user}

@router.post("/register", response_model=TokenOut)
def register_patient(data: PatientCreate, db: Session = Depends(get_db)):
    if data.clinic_id is None:
        raise HTTPException(status_code=422, detail="Choose a hospital before creating your account")
    clinic = db.query(Clinic).filter_by(id=data.clinic_id, is_active=True).first()
    if not clinic:
        raise HTTPException(status_code=404, detail="Hospital not found or inactive")
    email = data.email.lower()
    if db.query(User).filter(User.email.ilike(email)).first():
        raise HTTPException(status_code=409, detail="An account already exists for this email")
    user = User(full_name=data.full_name.strip(), email=email,
                password_hash=hash_password(data.password), role=Role.PATIENT,
                clinic_id=clinic.id)
    db.add(user)
    db.flush()
    db.add(PatientProfile(user_id=user.id, mobile=data.mobile, age=data.age,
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

@router.get("/setup-status")
def setup_status(db: Session = Depends(get_db)):
    available_hospitals = db.query(Clinic.id).filter(
        Clinic.is_active.is_(True), Clinic.admin_setup_completed.is_(False)).count()
    return {"setup_available": available_hospitals > 0}

@router.post("/setup-admin", response_model=TokenOut)
def setup_admin(data: AdminSetupIn, db: Session = Depends(get_db)):
    """Allow one public first-admin claim for each active hospital."""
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
                clinic_id=clinic.id)
    db.add(user)
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(status_code=409, detail="Clinic setup is already complete") from error
    db.refresh(user)
    return {"access_token": create_access_token(str(user.id)), "user": user}

@router.get("/me", response_model=UserOut)
def me(user=Depends(get_current_user), db: Session = Depends(get_db)):
    clinic = db.query(Clinic).filter(Clinic.id == user.clinic_id).first()
    return {"id": user.id, "full_name": user.full_name, "email": user.email,
            "role": user.role, "clinic_id": user.clinic_id,
            "clinic_name": clinic.name if clinic else "Hospital"}
