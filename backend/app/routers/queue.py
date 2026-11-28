from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect, HTTPException
from sqlalchemy.orm import Session
from app.database import get_db
from app.dependencies import get_current_user
from app.models import Appointment, AppointmentStatus, User, Role, Clinic
from app.realtime import hub
from app.security import decode_token

router = APIRouter(tags=["Queue"])

@router.get("/queue/{clinic_id}")
def queue(clinic_id: int, db: Session = Depends(get_db), user=Depends(get_current_user)):
    if user.clinic_id != clinic_id and user.role != Role.SUPER_ADMIN:
        raise HTTPException(403, "Clinic access denied")
    rows = db.query(Appointment).filter(
        Appointment.clinic_id == clinic_id,
        Appointment.status.in_([AppointmentStatus.WAITING_FOR_DOCTOR, AppointmentStatus.IN_PROGRESS])
    ).order_by(Appointment.scheduled_at).all()
    return [{"appointment_id": a.id, "patient_id": a.patient_id, "doctor_id": a.doctor_id,
             "scheduled_at": a.scheduled_at, "status": a.status.value} for a in rows]

@router.websocket("/ws/queue/{clinic_id}")
async def queue_socket(websocket: WebSocket, clinic_id: int):
    token = websocket.query_params.get("token")
    payload = decode_token(token) if token else None
    try:
        user_id = int(payload.get("sub")) if payload and payload.get("token_type") != "super_admin" else None
    except (TypeError, ValueError):
        user_id = None
    if user_id is None:
        await websocket.close(code=4401)
        return
    db_session = get_db()
    db = next(db_session)
    try:
        user = (db.query(User).join(Clinic, Clinic.id == User.clinic_id)
                .filter(User.id == user_id, User.is_active.is_(True),
                        User.clinic_id == clinic_id, Clinic.is_active.is_(True)).first())
        if not user:
            await websocket.close(code=4403)
            return
    finally:
        db_session.close()
    await hub.connect(clinic_id, websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        hub.disconnect(clinic_id, websocket)
