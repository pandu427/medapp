from datetime import datetime, timedelta

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base
from app.models import Clinic, MedicineOrder, Role, User
from app.routers.orders import assignable_orders


@pytest.fixture
def assignment_db():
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
    manager = User(
        full_name="Store Manager",
        email="manager@example.com",
        password_hash="not-used",
        role=Role.STORE_MANAGER,
        clinic_id=clinic.id,
    )
    patient = User(
        full_name="Test Patient",
        email="patient@example.com",
        password_hash="not-used",
        role=Role.PATIENT,
        clinic_id=clinic.id,
    )
    db.add_all([clinic, manager, patient])
    db.flush()

    start = datetime(2026, 1, 1)
    db.add_all([
        MedicineOrder(
            patient_id=patient.id,
            clinic_id=clinic.id,
            delivery_address=f"{day} Test Street",
            total_amount=100,
            created_at=start + timedelta(days=day),
        )
        for day in range(7)
    ])
    db.commit()
    yield db, manager
    db.close()
    engine.dispose()


def test_assignable_orders_returns_requested_page(assignment_db):
    db, manager = assignment_db

    first_page = assignable_orders(page=1, page_size=3, db=db, actor=manager)
    second_page = assignable_orders(page=2, page_size=3, db=db, actor=manager)

    assert first_page["total"] == 7
    assert first_page["page"] == 1
    assert [order["id"] for order in first_page["items"]] == [7, 6, 5]
    assert second_page["page"] == 2
    assert [order["id"] for order in second_page["items"]] == [4, 3, 2]
