from fastapi import Depends, HTTPException
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session
from app.database import get_db
from app.models import User, Role, SuperAdmin, Clinic
from app.security import decode_token

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/login")
super_admin_oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/super-admin/login")

def get_authenticated_user(token: str = Depends(oauth2_scheme), db: Session = Depends(get_db)):
    payload = decode_token(token)
    if not payload or not payload.get("sub") or payload.get("token_type") == "super_admin":
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    user = db.query(User).filter(User.id == int(payload["sub"]), User.is_active == True).first()
    if not user:
        raise HTTPException(status_code=401, detail="User not found or inactive")
    if user.role == Role.SUPER_ADMIN:
        raise HTTPException(status_code=403, detail="Use the separate Super Admin API")
    return user

def get_current_user(user: User = Depends(get_authenticated_user), db: Session = Depends(get_db)):
    if user.clinic_id is None:
        raise HTTPException(status_code=403, detail="Choose a hospital to access your dashboard")
    hospital = db.query(Clinic).filter(Clinic.id == user.clinic_id, Clinic.is_active.is_(True)).first()
    if not hospital:
        raise HTTPException(status_code=403, detail="Hospital is inactive")
    return user

def require_roles(*roles: Role):
    def checker(user: User = Depends(get_current_user)):
        if user.role not in roles:
            raise HTTPException(status_code=403, detail="Insufficient permissions")
        return user
    return checker

def get_current_super_admin(token: str = Depends(super_admin_oauth2_scheme), db: Session = Depends(get_db)):
    payload = decode_token(token)
    if not payload or payload.get("token_type") != "super_admin" or not payload.get("sub"):
        raise HTTPException(status_code=401, detail="Invalid or expired Super Admin token")
    try:
        admin = db.query(SuperAdmin).filter(SuperAdmin.id == int(payload["sub"]),
                                            SuperAdmin.role == "SUPER_ADMIN").first()
    except (TypeError, ValueError):
        admin = None
    if not admin:
        raise HTTPException(status_code=401, detail="Super Admin not found")
    return admin
