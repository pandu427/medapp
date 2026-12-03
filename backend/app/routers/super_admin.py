from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_super_admin
from app.models import (Appointment, Clinic, DoctorProfile, Invoice, MedicineOrder,
                        Role, SuperAdmin, SuperAdminAuditLog, User)
from app.security import create_super_admin_access_token, verify_password
from app.schemas import AppEmail
from app.security import hash_password

router = APIRouter(prefix="/api/super-admin", tags=["Super Admin"])


class LoginIn(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=1, max_length=256)


class HospitalCreateIn(BaseModel):
    hospital_name: str = Field(min_length=2, max_length=180)
    location: str = Field(default="", max_length=255)


class HospitalStatusIn(BaseModel):
    status: str


class HospitalUserCreateIn(BaseModel):
    full_name: str = Field(min_length=1, max_length=160)
    email: AppEmail
    password: str = Field(min_length=10)
    role: str = "CLINIC_ADMIN"
    specialization: str = Field(default="General Medicine", max_length=120)


class HospitalUserUpdateIn(BaseModel):
    is_active: bool | None = None
    role: str | None = None


def hospital_data(hospital: Clinic):
    return {
        "id": hospital.id,
        "hospital_name": hospital.name,
        "hospital_code": hospital.hospital_code,
        "location": hospital.address,
        "address": hospital.address,
        "status": "ACTIVE" if hospital.is_active else "INACTIVE",
        "created_at": hospital.created_at,
        "updated_at": hospital.updated_at,
    }


@router.post("/login")
def login(data: LoginIn, db: Session = Depends(get_db)):
    admin = db.query(SuperAdmin).filter(SuperAdmin.email == data.email.strip().lower()).first()
    if not admin or admin.role != "SUPER_ADMIN" or not verify_password(data.password, admin.password_hash):
        raise HTTPException(status_code=401, detail="Incorrect email or password")
    return {
        "access_token": create_super_admin_access_token(str(admin.id)),
        "token_type": "bearer",
        "admin": {"id": admin.id, "name": admin.name, "email": admin.email, "role": admin.role},
    }


@router.post("/hospitals", status_code=201)
def create_hospital(data: HospitalCreateIn, db: Session = Depends(get_db),
                    actor: SuperAdmin = Depends(get_current_super_admin)):
    name = data.hospital_name.strip()
    if len(name) < 2:
        raise HTTPException(status_code=422, detail="Hospital name must contain at least 2 characters")
    if db.query(Clinic).filter(Clinic.name.ilike(name)).first():
        raise HTTPException(status_code=409, detail="Hospital name already exists")
    hospital = Clinic(name=name, address=data.location.strip(), is_active=True)
    db.add(hospital)
    try:
        db.flush()
        hospital.hospital_code = f"HOSP{hospital.id:03d}"
        db.add(SuperAdminAuditLog(actor_id=actor.id, action="HOSPITAL_CREATED",
                                  entity_type="HOSPITAL", entity_id=hospital.id,
                                  details=f"Registered hospital: {name}"))
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(status_code=409, detail="Hospital name or code already exists") from error
    db.refresh(hospital)
    return {"success": True, "message": "Hospital registered successfully", "data": hospital_data(hospital)}


@router.get("/hospitals")
def list_hospitals(db: Session = Depends(get_db),
                   _: SuperAdmin = Depends(get_current_super_admin)):
    hospitals = db.query(Clinic).order_by(Clinic.id.asc()).all()
    return {"success": True, "data": [hospital_data(hospital) for hospital in hospitals]}


@router.get("/hospitals/{hospital_id}")
def get_hospital(hospital_id: int, db: Session = Depends(get_db),
                 _: SuperAdmin = Depends(get_current_super_admin)):
    hospital = db.query(Clinic).filter(Clinic.id == hospital_id).first()
    if not hospital:
        raise HTTPException(status_code=404, detail="Hospital not found")
    return {"success": True, "data": hospital_data(hospital)}


@router.patch("/hospitals/{hospital_id}/status")
def set_hospital_status(hospital_id: int, data: HospitalStatusIn, db: Session = Depends(get_db),
                        actor: SuperAdmin = Depends(get_current_super_admin)):
    status = data.status.strip().upper()
    if status not in {"ACTIVE", "INACTIVE"}:
        raise HTTPException(status_code=422, detail="Status must be ACTIVE or INACTIVE")
    hospital = db.query(Clinic).filter(Clinic.id == hospital_id).first()
    if not hospital:
        raise HTTPException(status_code=404, detail="Hospital not found")
    hospital.is_active = status == "ACTIVE"
    hospital.updated_at = datetime.utcnow()
    db.add(SuperAdminAuditLog(actor_id=actor.id, action="HOSPITAL_STATUS_CHANGED",
                              entity_type="HOSPITAL", entity_id=hospital.id,
                              details=f"Status changed to {status}"))
    db.commit()
    db.refresh(hospital)
    return {"success": True, "message": "Hospital status updated successfully", "data": hospital_data(hospital)}


@router.get("/hospitals/{hospital_id}/overview")
def hospital_overview(hospital_id: int, db: Session = Depends(get_db),
                      _: SuperAdmin = Depends(get_current_super_admin)):
    hospital = db.query(Clinic).filter(Clinic.id == hospital_id).first()
    if not hospital:
        raise HTTPException(status_code=404, detail="Hospital not found")
    users = db.query(User).filter(User.clinic_id == hospital_id)
    return {
        "hospital_id": hospital.id,
        "hospital_name": hospital.name,
        "patients": users.filter(User.role == Role.PATIENT, User.is_active.is_(True)).count(),
        "active_staff": users.filter(User.role.in_([Role.CLINIC_ADMIN, Role.DOCTOR, Role.RECEPTIONIST,
            Role.SCANNING, Role.LABORATORY, Role.DELIVERY]), User.is_active.is_(True)).count(),
        "appointments": db.query(Appointment).filter(Appointment.clinic_id == hospital_id).count(),
        "orders": db.query(MedicineOrder).filter(MedicineOrder.clinic_id == hospital_id).count(),
        "invoices": db.query(Invoice).filter(Invoice.clinic_id == hospital_id).count(),
    }


@router.get("/hospitals/{hospital_id}/users")
def hospital_users(hospital_id: int, db: Session = Depends(get_db),
                   _: SuperAdmin = Depends(get_current_super_admin)):
    if not db.query(Clinic.id).filter(Clinic.id == hospital_id).first():
        raise HTTPException(status_code=404, detail="Hospital not found")
    rows = (db.query(User).filter(User.clinic_id == hospital_id,
                                  ~User.email.like("%@guest.invalid"))
            .order_by(User.created_at.desc()).all())
    specializations = {profile.user_id: profile.specialization for profile in
                       db.query(DoctorProfile).filter(DoctorProfile.user_id.in_([u.id for u in rows])).all()} if rows else {}
    return [{"id": user.id, "full_name": user.full_name, "email": user.email,
             "role": user.role.value, "is_active": user.is_active,
             "specialization": specializations.get(user.id)} for user in rows]


@router.post("/hospitals/{hospital_id}/users", status_code=201)
def create_hospital_user(hospital_id: int, data: HospitalUserCreateIn, db: Session = Depends(get_db),
                         actor: SuperAdmin = Depends(get_current_super_admin)):
    hospital = db.query(Clinic).filter(Clinic.id == hospital_id, Clinic.is_active.is_(True)).first()
    if not hospital:
        raise HTTPException(status_code=404, detail="Hospital not found or inactive")
    try:
        role = Role(data.role.strip().upper())
    except ValueError:
        role = None
    allowed_roles = {Role.CLINIC_ADMIN, Role.DOCTOR, Role.RECEPTIONIST,
                     Role.SCANNING, Role.LABORATORY, Role.DELIVERY}
    if role not in allowed_roles:
        raise HTTPException(status_code=422, detail="Choose a hospital staff role")
    email = str(data.email).strip().lower()
    if db.query(User.id).filter(User.email.ilike(email)).first():
        raise HTTPException(status_code=409, detail="An account already uses this email address")
    user = User(full_name=data.full_name.strip(), email=email,
                password_hash=hash_password(data.password), role=role, clinic_id=hospital.id)
    db.add(user)
    db.flush()
    if role == Role.CLINIC_ADMIN:
        hospital.admin_setup_completed = True
    if role == Role.DOCTOR:
        db.add(DoctorProfile(user_id=user.id, specialization=data.specialization.strip() or "General Medicine"))
    db.add(SuperAdminAuditLog(actor_id=actor.id, action="HOSPITAL_USER_CREATED",
                              entity_type="USER", entity_id=user.id,
                              details=f"Created {role.value} for hospital {hospital.id}"))
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(status_code=409, detail="An account already uses this email address") from error
    db.refresh(user)
    return {"id": user.id, "full_name": user.full_name, "email": user.email,
            "role": user.role.value, "hospital_id": user.clinic_id, "is_active": user.is_active}


@router.patch("/hospitals/{hospital_id}/users/{user_id}")
def update_hospital_user(hospital_id: int, user_id: int, data: HospitalUserUpdateIn,
                         db: Session = Depends(get_db), actor: SuperAdmin = Depends(get_current_super_admin)):
    user = db.query(User).filter(User.id == user_id, User.clinic_id == hospital_id).first()
    if not user or user.role == Role.SUPER_ADMIN:
        raise HTTPException(status_code=404, detail="Hospital user not found")
    if data.is_active is None and data.role is None:
        raise HTTPException(status_code=422, detail="Provide a status or role update")
    changes = []
    if data.role is not None:
        try:
            new_role = Role(data.role.strip().upper())
        except ValueError:
            new_role = None
        allowed_roles = {Role.CLINIC_ADMIN, Role.DOCTOR, Role.RECEPTIONIST,
                         Role.SCANNING, Role.LABORATORY, Role.DELIVERY}
        if new_role not in allowed_roles:
            raise HTTPException(status_code=422, detail="Choose a hospital staff role")
        if user.role != new_role:
            user.role = new_role
            changes.append(f"role={new_role.value}")
    if data.is_active is not None and user.is_active != data.is_active:
        user.is_active = data.is_active
        changes.append(f"active={data.is_active}")
    if changes:
        db.add(SuperAdminAuditLog(actor_id=actor.id, action="HOSPITAL_USER_UPDATED",
                                  entity_type="USER", entity_id=user.id,
                                  details=f"Hospital {hospital_id}: {', '.join(changes)}"))
        db.commit()
        db.refresh(user)
    return {"id": user.id, "full_name": user.full_name, "email": user.email,
            "role": user.role.value, "hospital_id": user.clinic_id, "is_active": user.is_active}
