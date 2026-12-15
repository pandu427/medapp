from datetime import datetime, timedelta

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.models import Clinic, MedicineOrder, Role, User
from app.routers import orders


@pytest.fixture
def order_client():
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
    patient = User(
        full_name="Test Patient",
        email="patient@example.com",
        password_hash="not-used",
        role=Role.PATIENT,
        clinic_id=clinic.id,
    )
    db.add_all([clinic, patient])
    db.commit()

    app = FastAPI()
    app.include_router(orders.router, prefix="/api/v1")

    def override_db():
        yield db

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[orders.get_current_user] = lambda: patient
    client = TestClient(app)
    yield client, db, clinic
    db.close()
    engine.dispose()


def test_delivery_quote_returns_fixed_fee_without_location(order_client):
    client, _, _ = order_client

    response = client.get("/api/v1/orders/delivery-quote")

    assert response.status_code == 200
    assert response.json() == {"available": True, "delivery_charge": 70}


def test_order_uses_flat_delivery_fee_without_patient_or_clinic_location(order_client):
    client, db, clinic = order_client
    clinic.latitude = None
    clinic.longitude = None

    response = client.post(
        "/api/v1/orders",
        json={
            "items": [{"product_id": "paracetamol-500", "quantity": 1}],
            "delivery_address": "123 Test Street, City",
        },
    )

    assert response.status_code == 200
    order_data = response.json()
    assert order_data["delivery_charge"] == 70
    assert "delivery_distance_km" not in order_data
    assert order_data["total_amount"] == 25 + 70
    order = db.query(MedicineOrder).filter_by(id=order_data["id"]).one()
    assert order.delivery_distance_km is None


def test_upi_payment_settings_are_available_to_patients(order_client):
    client, _, clinic = order_client
    clinic.upi_id = "clinic@bank"

    response = client.get("/api/v1/orders/payment-settings")

    assert response.status_code == 200
    assert response.json() == {
        "clinic_name": "Test Clinic",
        "upi_id": "clinic@bank",
        "configured": True,
    }


def test_upi_order_requires_clinic_upi_id(order_client):
    client, db, _ = order_client

    response = client.post(
        "/api/v1/orders",
        json={
            "items": [{"product_id": "paracetamol-500", "quantity": 1}],
            "delivery_address": "123 Test Street, City",
            "payment_method": "UPI",
        },
    )

    assert response.status_code == 503
    assert "UPI payments are not set up" in response.json()["detail"]
    assert db.query(MedicineOrder).count() == 0


def test_upi_order_is_created_with_configured_clinic_upi_id(order_client):
    client, _, clinic = order_client
    clinic.upi_id = "clinic@bank"

    response = client.post(
        "/api/v1/orders",
        json={
            "items": [{"product_id": "paracetamol-500", "quantity": 1}],
            "delivery_address": "123 Test Street, City",
            "payment_method": "UPI",
        },
    )

    assert response.status_code == 200
    assert response.json()["payment_method"] == "UPI"
    assert response.json()["payment_status"] == "PENDING"


def test_patient_order_history_returns_requested_page(order_client):
    client, db, clinic = order_client
    patient = db.query(User).filter_by(email="patient@example.com").one()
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

    first_page = client.get("/api/v1/orders", params={"page": 1, "page_size": 3})
    second_page = client.get("/api/v1/orders", params={"page": 2, "page_size": 3})

    assert first_page.status_code == 200
    assert first_page.json()["total"] == 7
    assert first_page.json()["page"] == 1
    assert [order["id"] for order in first_page.json()["items"]] == [7, 6, 5]
    assert second_page.status_code == 200
    assert second_page.json()["page"] == 2
    assert [order["id"] for order in second_page.json()["items"]] == [4, 3, 2]