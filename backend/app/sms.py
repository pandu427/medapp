from datetime import datetime, timedelta
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError
import base64
import json
import re

from sqlalchemy.orm import Session

from app.core.config import settings
from app.models import SmsMessage, PatientProfile, DoctorProfile


def canonical_mobile(value: str) -> str:
    raw = (value or "").strip()
    digits = re.sub(r"\D", "", raw)
    if not 7 <= len(digits) <= 15:
        raise ValueError("Enter a valid phone number with 7 to 15 digits")
    if raw.startswith("+"):
        return f"+{digits}"
    country_code = re.sub(r"\D", "", settings.sms_default_country_code)
    if not country_code:
        raise ValueError("The default SMS country code is not configured")
    if digits.startswith(country_code) and len(digits) > len(country_code):
        return f"+{digits}"
    return f"+{country_code}{digits}"


def send_password_otp(recipient: str, code: str):
    if not (settings.sms_enabled and settings.twilio_account_sid and
            settings.twilio_auth_token and settings.twilio_from_number):
        raise RuntimeError("SMS delivery is not configured")
    number = canonical_mobile(recipient)
    endpoint = f"https://api.twilio.com/2010-04-01/Accounts/{settings.twilio_account_sid}/Messages.json"
    payload = urlencode({
        "To": number,
        "From": settings.twilio_from_number,
        "Body": f"Your Medical Management password reset code is {code}. It expires in 10 minutes. Do not share this code.",
    }).encode()
    token = base64.b64encode(f"{settings.twilio_account_sid}:{settings.twilio_auth_token}".encode()).decode()
    request = Request(endpoint, data=payload, headers={"Authorization": f"Basic {token}",
                     "Content-Type": "application/x-www-form-urlencoded"})
    with urlopen(request, timeout=12) as response:
        result = json.loads(response.read().decode())
    if result.get("status") in ("failed", "undelivered"):
        raise RuntimeError(f"SMS provider rejected password recovery message: {result.get('status')}")


def queue_sms(db: Session, clinic_id: int, recipient: str, body: str, *, name: str = "",
              audience: str = "PATIENT", event_type: str = "MANUAL", created_by: int | None = None,
              scheduled_for: datetime | None = None):
    number = (recipient or "").strip()
    if not number:
        return None
    item = SmsMessage(clinic_id=clinic_id, recipient=number, recipient_name=name[:160],
                      audience=audience, body=body[:1600], event_type=event_type,
                      created_by=created_by, scheduled_for=scheduled_for)
    db.add(item)
    db.flush()
    return item


def deliver_sms(item: SmsMessage, db: Session):
    """Attempt delivery when Twilio is configured; otherwise retain a visible queued item."""
    if item.scheduled_for and item.scheduled_for > datetime.utcnow():
        return item
    if not (settings.sms_enabled and settings.twilio_account_sid and
            settings.twilio_auth_token and settings.twilio_from_number):
        return item
    endpoint = f"https://api.twilio.com/2010-04-01/Accounts/{settings.twilio_account_sid}/Messages.json"
    payload = urlencode({"To": item.recipient, "From": settings.twilio_from_number, "Body": item.body}).encode()
    token = base64.b64encode(f"{settings.twilio_account_sid}:{settings.twilio_auth_token}".encode()).decode()
    request = Request(endpoint, data=payload, headers={"Authorization": f"Basic {token}",
                     "Content-Type": "application/x-www-form-urlencoded"})
    try:
        with urlopen(request, timeout=12) as response:
            result = json.loads(response.read().decode())
        item.provider_id = result.get("sid", "")
        item.status = "SENT" if result.get("status") in ("queued", "sending", "sent") else "FAILED"
        item.sent_at = datetime.utcnow() if item.status == "SENT" else None
        item.error = "" if item.status == "SENT" else f"Provider status: {result.get('status', 'unknown')}"[:500]
    except (HTTPError, URLError, TimeoutError, ValueError) as exc:
        item.status = "FAILED"
        item.error = str(exc)[:500]
    db.flush()
    return item


def appointment_sms(db: Session, appointment, patient, doctor, *, event_type="APPOINTMENT_BOOKED", created_by=None, update_label=""):
    when = appointment.scheduled_at.strftime("%a, %d %b %Y at %I:%M %p")
    clinic_id = appointment.clinic_id
    patient_profile = db.query(PatientProfile).filter_by(user_id=patient.id).first()
    doctor_profile = db.query(DoctorProfile).filter_by(user_id=doctor.id).first()
    patient_mobile = getattr(patient_profile, "mobile", "") or getattr(patient, "mobile", "")
    doctor_mobile = getattr(doctor_profile, "mobile", "") or getattr(doctor, "mobile", "")
    if event_type == "APPOINTMENT_BOOKED":
        patient_text = f"MEED: Appointment confirmed with Dr. {doctor.full_name} on {when}."
        doctor_text = f"MEED: New appointment with {patient.full_name} on {when}."
    elif event_type == "APPOINTMENT_UPDATED":
        patient_text = f"MEED: Appointment with Dr. {doctor.full_name} updated: {update_label}. Appointment time: {when}."
        doctor_text = f"MEED: Appointment with {patient.full_name} updated: {update_label}. Appointment time: {when}."
    else:
        patient_text = f"MEED: Your appointment with Dr. {doctor.full_name} was rescheduled to {when}."
        doctor_text = f"MEED: Appointment with {patient.full_name} was rescheduled to {when}."
    messages = []
    patient_message = queue_sms(db, clinic_id, patient_mobile, patient_text, name=patient.full_name,
                                audience="PATIENT", event_type=event_type, created_by=created_by)
    doctor_message = queue_sms(db, clinic_id, doctor_mobile, doctor_text, name=doctor.full_name,
                               audience="DOCTOR", event_type=event_type, created_by=created_by)
    messages.extend(message for message in (patient_message, doctor_message) if message is not None)
    if patient_mobile and event_type == "APPOINTMENT_BOOKED":
        reminder_at = appointment.scheduled_at - timedelta(hours=24)
        if reminder_at > datetime.utcnow():
            reminder = queue_sms(db, clinic_id, patient_mobile,
                f"MEED reminder: Appointment with Dr. {doctor.full_name} is tomorrow at {when}.",
                name=patient.full_name, audience="PATIENT", event_type="APPOINTMENT_REMINDER",
                created_by=created_by, scheduled_for=reminder_at)
            if reminder:
                messages.append(reminder)
    return messages
