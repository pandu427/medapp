from datetime import datetime, timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.models import Appointment, AppointmentStatus, AuditLog, Clinic, Role, SmsMessage, User, Visit
from app.routers import appointments
from app.schemas import ManagedAppointmentCreate


@pytest.fixture
def transition_client():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    Base.metadata.create_all(bind=engine)
    test_session = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    db = test_session()
    clinic = Clinic(
        id=1,
        name="Test Clinic",
        address="",
        hospital_code="TEST001",
        latitude=0,
        longitude=0,
    )
    doctor = User(
        full_name="Test Doctor",
        email="doctor@example.com",
        password_hash="not-used",
        role=Role.DOCTOR,
        clinic_id=clinic.id,
    )
    patient = User(
        full_name="Test Patient",
        email="patient@example.com",
        password_hash="not-used",
        role=Role.PATIENT,
        clinic_id=clinic.id,
    )
    db.add_all([clinic, doctor, patient])
    db.flush()
    appointment = Appointment(
        clinic_id=clinic.id,
        patient_id=patient.id,
        doctor_id=doctor.id,
        scheduled_at=datetime.utcnow() + timedelta(days=1),
        status=AppointmentStatus.IN_PROGRESS,
    )
    db.add(appointment)
    db.flush()
    visit = Visit(appointment_id=appointment.id, patient_id=patient.id, visit_number=1)
    db.add(visit)
    db.commit()

    app = FastAPI()
    app.include_router(appointments.router, prefix="/api/v1")

    def override_db():
        yield db

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[appointments.get_current_user] = lambda: doctor
    client = TestClient(app)
    yield client, db, appointment, visit
    db.close()
    engine.dispose()


def test_repeating_current_appointment_status_is_idempotent(transition_client):
    client, db, appointment, visit = transition_client

    response = client.post(
        f"/api/v1/appointments/{appointment.id}/transition",
        json={"status": "IN_PROGRESS"},
    )

    assert response.status_code == 200
    assert response.json()["status"] == "IN_PROGRESS"
    assert response.json()["visit_id"] == visit.id
    assert db.query(AuditLog).count() == 0


def test_walk_in_appointment_saves_contact_and_queues_patient_sms(transition_client, monkeypatch):
    _, db, _, _ = transition_client
    doctor = db.query(User).filter_by(role=Role.DOCTOR).first()
    monkeypatch.setattr(appointments, "deliver_sms", lambda item, db: item)
    appointment_time = datetime.utcnow() + timedelta(days=3)

    result = appointments.create_managed_appointment(
        ManagedAppointmentCreate(
            patient_name="Walk-in Patient",
            patient_mobile="+15551234567",
            doctor_id=doctor.id,
            scheduled_at=appointment_time,
        ),
        db,
        doctor,
    )

    walk_in = db.query(User).filter(User.email.like("walkin-%@guest.invalid")).one()
    message = db.query(SmsMessage).filter_by(audience="PATIENT", event_type="APPOINTMENT_BOOKED").one()
    assert walk_in.mobile == "+15551234567"
    assert result["patient_mobile"] == "+15551234567"
    assert message.recipient == "+15551234567"
