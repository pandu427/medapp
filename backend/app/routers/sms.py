from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import require_roles
from app.models import Role, SmsMessage
from app.sms import queue_sms, deliver_sms

router = APIRouter(prefix="/sms", tags=["SMS notifications"])
ADMIN_ROLES = (Role.CLINIC_ADMIN, Role.RECEPTIONIST)


class ManualSms(BaseModel):
    recipient: str = Field(min_length=7, max_length=30)
    recipient_name: str = Field(default="", max_length=160)
    audience: str = Field(default="PATIENT", pattern="^(PATIENT|DOCTOR|OTHER)$")
    body: str = Field(min_length=1, max_length=1600)


def serialize(item):
    return {"id": item.id, "recipient": item.recipient, "recipient_name": item.recipient_name,
            "audience": item.audience, "body": item.body, "event_type": item.event_type,
            "status": item.status, "provider_id": item.provider_id, "error": item.error,
            "created_at": item.created_at.isoformat() + "Z",
            "scheduled_for": item.scheduled_for.isoformat() + "Z" if item.scheduled_for else None,
            "sent_at": item.sent_at.isoformat() + "Z" if item.sent_at else None}


@router.get("")
def sms_history(limit: int = Query(default=100, ge=1, le=500), db: Session = Depends(get_db),
                user=Depends(require_roles(*ADMIN_ROLES))):
    rows = db.query(SmsMessage).filter_by(clinic_id=user.clinic_id).order_by(
        SmsMessage.created_at.desc()).limit(limit).all()
    total = db.query(SmsMessage).filter_by(clinic_id=user.clinic_id).count()
    sent = db.query(SmsMessage).filter_by(clinic_id=user.clinic_id, status="SENT").count()
    queued = db.query(SmsMessage).filter_by(clinic_id=user.clinic_id, status="QUEUED").count()
    failed = db.query(SmsMessage).filter_by(clinic_id=user.clinic_id, status="FAILED").count()
    return {"items": [serialize(row) for row in rows], "usage": {"total": total, "sent": sent,
            "queued": queued, "failed": failed, "credits_remaining": None}}


@router.post("/send")
def send_manual(data: ManualSms, db: Session = Depends(get_db),
                user=Depends(require_roles(Role.CLINIC_ADMIN))):
    item = queue_sms(db, user.clinic_id, data.recipient, data.body.strip(),
                     name=data.recipient_name.strip(), audience=data.audience,
                     created_by=user.id)
    deliver_sms(item, db)
    db.commit(); db.refresh(item)
    return serialize(item)


@router.post("/{message_id}/retry")
def retry_sms(message_id: int, db: Session = Depends(get_db),
              user=Depends(require_roles(Role.CLINIC_ADMIN))):
    item = db.query(SmsMessage).filter_by(id=message_id, clinic_id=user.clinic_id).first()
    if not item:
        raise HTTPException(404, "SMS message not found")
    if item.status not in ("FAILED", "QUEUED"):
        raise HTTPException(409, "Only queued or failed messages can be retried")
    item.status = "QUEUED"; item.error = ""
    deliver_sms(item, db)
    db.commit(); db.refresh(item)
    return serialize(item)
