import re
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import inspect, text
from app.core.config import settings
from app.database import Base, engine
from app.routers import auth, patients, doctors, appointments, clinical, admin, queue, orders, super_admin, sms

Base.metadata.create_all(bind=engine)

from app.models import Clinic

# Patient accounts are created before a hospital is selected, so their clinic
# reference must be nullable. Upgrade existing databases without changing
# already-associated users.
user_columns = {column["name"]: column for column in inspect(engine).get_columns("users")}
if not user_columns["clinic_id"]["nullable"]:
    if engine.dialect.name == "postgresql":
        with engine.begin() as connection:
            connection.execute(text("ALTER TABLE users ALTER COLUMN clinic_id DROP NOT NULL"))
    elif engine.dialect.name == "sqlite":
        with engine.connect() as connection:
            connection.exec_driver_sql("PRAGMA foreign_keys=OFF")
            connection.commit()
            try:
                with connection.begin():
                    create_sql = connection.execute(text(
                        "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'"
                    )).scalar_one()
                    create_sql, table_match = re.subn(
                        r'(?i)^CREATE TABLE\s+(?:IF NOT EXISTS\s+)?(?:"users"|`users`|\[users\]|users)(?=\s|\()',
                        "CREATE TABLE users_new", create_sql, count=1,
                    )
                    create_sql, column_match = re.subn(
                        r'(?i)(["`]?clinic_id["`]?\s+[^,\n]+?)\s+NOT NULL\b',
                        r"\1", create_sql, count=1,
                    )
                    if table_match != 1 or column_match != 1:
                        raise RuntimeError("Unable to make users.clinic_id nullable")
                    preserved_objects = connection.execute(text(
                        "SELECT sql FROM sqlite_master WHERE tbl_name = 'users' "
                        "AND type IN ('index', 'trigger') AND sql IS NOT NULL"
                    )).scalars().all()
                    connection.exec_driver_sql(create_sql)
                    connection.exec_driver_sql(
                        "INSERT INTO users_new SELECT * FROM users"
                    )
                    connection.exec_driver_sql("DROP TABLE users")
                    connection.exec_driver_sql("ALTER TABLE users_new RENAME TO users")
                    for statement in preserved_objects:
                        connection.exec_driver_sql(statement)
            finally:
                connection.exec_driver_sql("PRAGMA foreign_keys=ON")
                connection.commit()
    else:
        raise RuntimeError(f"Unsupported database dialect for nullable users.clinic_id: {engine.dialect.name}")

with engine.begin() as connection:
    user_columns = {column["name"] for column in inspect(connection).get_columns("users")}
    if "mobile" not in user_columns:
        connection.execute(text("ALTER TABLE users ADD COLUMN mobile VARCHAR(30) NOT NULL DEFAULT ''"))
    if "profile_photo" not in user_columns:
        photo_type = "BYTEA" if engine.dialect.name == "postgresql" else "BLOB"
        connection.execute(text(f"ALTER TABLE users ADD COLUMN profile_photo {photo_type}"))
    if "profile_photo_type" not in user_columns:
        connection.execute(text("ALTER TABLE users ADD COLUMN profile_photo_type VARCHAR(30) NOT NULL DEFAULT ''"))
    super_admin_columns = {column["name"] for column in inspect(connection).get_columns("super_admins")}
    if "mobile" not in super_admin_columns:
        connection.execute(text("ALTER TABLE super_admins ADD COLUMN mobile VARCHAR(30) NOT NULL DEFAULT ''"))
    if "profile_photo" not in super_admin_columns:
        photo_type = "BYTEA" if engine.dialect.name == "postgresql" else "BLOB"
        connection.execute(text(f"ALTER TABLE super_admins ADD COLUMN profile_photo {photo_type}"))
    if "profile_photo_type" not in super_admin_columns:
        connection.execute(text("ALTER TABLE super_admins ADD COLUMN profile_photo_type VARCHAR(30) NOT NULL DEFAULT ''"))
    challenge_columns = {column["name"] for column in inspect(connection).get_columns("password_reset_challenges")}
    if "verified" not in challenge_columns:
        connection.execute(text("ALTER TABLE password_reset_challenges ADD COLUMN verified BOOLEAN NOT NULL DEFAULT FALSE"))

# Add staff role values to existing PostgreSQL enum types during upgrades.
if engine.dialect.name == "postgresql":
    with engine.begin() as connection:
        for role_value in ("SCANNING", "LABORATORY", "DELIVERY", "STORE_MANAGER"):
            connection.execute(text(f'ALTER TYPE "role" ADD VALUE IF NOT EXISTS \'{role_value}\''))

# Lightweight startup migration for existing databases. This adds the profile
# fields without requiring a separate migration step for local installations.
with engine.begin() as connection:
    doctor_columns = {column["name"] for column in inspect(connection).get_columns("doctor_profiles")}
    if "mobile" not in doctor_columns:
        connection.execute(text("ALTER TABLE doctor_profiles ADD COLUMN mobile VARCHAR(30) DEFAULT ''"))

with engine.begin() as connection:
    existing_columns = {column["name"] for column in inspect(connection).get_columns("patient_profiles")}
    if "systolic_bp" not in existing_columns:
        connection.execute(text("ALTER TABLE patient_profiles ADD COLUMN systolic_bp INTEGER"))
    if "diastolic_bp" not in existing_columns:
        connection.execute(text("ALTER TABLE patient_profiles ADD COLUMN diastolic_bp INTEGER"))

with engine.begin() as connection:
    connection.execute(text(
        "UPDATE users SET mobile = (SELECT patient_profiles.mobile FROM patient_profiles "
        "WHERE patient_profiles.user_id = users.id) "
        "WHERE mobile = '' AND EXISTS (SELECT 1 FROM patient_profiles "
        "WHERE patient_profiles.user_id = users.id AND patient_profiles.mobile <> '')"
    ))
    connection.execute(text(
        "UPDATE users SET mobile = (SELECT doctor_profiles.mobile FROM doctor_profiles "
        "WHERE doctor_profiles.user_id = users.id) "
        "WHERE mobile = '' AND EXISTS (SELECT 1 FROM doctor_profiles "
        "WHERE doctor_profiles.user_id = users.id AND doctor_profiles.mobile <> '')"
    ))

# Add hospital metadata to legacy clinic tables, then assign stable codes to
# existing rows. New hospitals are created through the Super Admin API.
with engine.begin() as connection:
    clinic_columns = {column["name"] for column in inspect(connection).get_columns("clinics")}
    if "hospital_code" not in clinic_columns:
        connection.execute(text("ALTER TABLE clinics ADD COLUMN hospital_code VARCHAR(24)"))
        connection.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_clinics_hospital_code ON clinics (hospital_code)"))
    if "created_at" not in clinic_columns:
        connection.execute(text("ALTER TABLE clinics ADD COLUMN created_at TIMESTAMP"))
        connection.execute(text("UPDATE clinics SET created_at = CURRENT_TIMESTAMP WHERE created_at IS NULL"))
    if "updated_at" not in clinic_columns:
        connection.execute(text("ALTER TABLE clinics ADD COLUMN updated_at TIMESTAMP"))
        connection.execute(text("UPDATE clinics SET updated_at = CURRENT_TIMESTAMP WHERE updated_at IS NULL"))
    if "admin_setup_completed" not in clinic_columns:
        connection.execute(text("ALTER TABLE clinics ADD COLUMN admin_setup_completed BOOLEAN DEFAULT FALSE"))
    if "latitude" not in clinic_columns:
        connection.execute(text("ALTER TABLE clinics ADD COLUMN latitude FLOAT"))
    if "longitude" not in clinic_columns:
        connection.execute(text("ALTER TABLE clinics ADD COLUMN longitude FLOAT"))
    if "upi_id" not in clinic_columns:
        connection.execute(text("ALTER TABLE clinics ADD COLUMN upi_id VARCHAR(128)"))
    connection.execute(text("UPDATE clinics SET admin_setup_completed = TRUE WHERE EXISTS "
                            "(SELECT 1 FROM users WHERE users.clinic_id = clinics.id AND users.role = 'CLINIC_ADMIN')"))
    clinics = connection.execute(text("SELECT id FROM clinics WHERE hospital_code IS NULL ORDER BY id")).all()
    for (clinic_id,) in clinics:
        connection.execute(text("UPDATE clinics SET hospital_code = :code WHERE id = :id"),
                           {"code": f"HOSP{clinic_id:03d}", "id": clinic_id})

# Query Clinic only after upgrading legacy schemas to include the ORM columns.
from sqlalchemy.orm import Session
with Session(engine) as session:
    if session.query(Clinic).filter_by(id=settings.clinic_id).first() is None:
        session.add(Clinic(id=settings.clinic_id, name="Main Hospital", address="",
                           hospital_code=f"HOSP{settings.clinic_id:03d}"))
        session.commit()

with engine.begin() as connection:
    order_columns = {column["name"] for column in inspect(connection).get_columns("medicine_orders")}
    if "delivery_person_id" not in order_columns:
        connection.execute(text("ALTER TABLE medicine_orders ADD COLUMN delivery_person_id INTEGER REFERENCES users(id)"))
    if "delivery_distance_km" not in order_columns:
        connection.execute(text("ALTER TABLE medicine_orders ADD COLUMN delivery_distance_km FLOAT"))
    if "payment_method" not in order_columns:
        connection.execute(text(
            "ALTER TABLE medicine_orders ADD COLUMN payment_method VARCHAR(30) "
            "NOT NULL DEFAULT 'CASH_ON_DELIVERY'"
        ))
    if "payment_status" not in order_columns:
        connection.execute(text(
            "ALTER TABLE medicine_orders ADD COLUMN payment_status VARCHAR(24) "
            "NOT NULL DEFAULT 'PENDING'"
        ))
    connection.execute(text(
        "UPDATE medicine_orders SET payment_method = 'UPI' "
        "WHERE payment_method = 'PHONEPE_UPI'"
    ))

with engine.begin() as connection:
    consultation_columns = {column["name"] for column in inspect(connection).get_columns("consultations")}
    consultation_migrations = {
        "treatment_details": "TEXT",
        "doctor_advice": "TEXT",
        "follow_up_date": "DATE",
    }
    for column, column_type in consultation_migrations.items():
        if column not in consultation_columns:
            connection.execute(text(f"ALTER TABLE consultations ADD COLUMN {column} {column_type}"))

    prescription_columns = {column["name"] for column in inspect(connection).get_columns("prescriptions")}
    prescription_migrations = {
        "medicine_name": "VARCHAR(180)",
        "dosage": "VARCHAR(100)",
        "frequency": "VARCHAR(100)",
        "duration": "VARCHAR(100)",
        "timing": "VARCHAR(40)",
    }
    for column, column_type in prescription_migrations.items():
        if column not in prescription_columns:
            connection.execute(text(f"ALTER TABLE prescriptions ADD COLUMN {column} {column_type}"))

    investigation_columns = {column["name"] for column in inspect(connection).get_columns("investigations")}
    if "result" not in investigation_columns:
        connection.execute(text("ALTER TABLE investigations ADD COLUMN result TEXT DEFAULT ''"))
    if "report_pdf" not in investigation_columns:
        binary_type = "BYTEA" if engine.dialect.name == "postgresql" else "BLOB"
        connection.execute(text(f"ALTER TABLE investigations ADD COLUMN report_pdf {binary_type}"))
    if "report_filename" not in investigation_columns:
        connection.execute(text("ALTER TABLE investigations ADD COLUMN report_filename VARCHAR(255) DEFAULT ''"))

app = FastAPI(title="Medical Management System API", version="1.0.0")
app.add_middleware(CORSMiddleware, allow_origins=settings.allowed_origins,
                   allow_origin_regex=r"https?://(localhost|127\.0\.0\.1|\[::1\]|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})(:\d+)?",
                   allow_credentials=True, allow_methods=["*"], allow_headers=["*"])

for router in (auth.router, patients.router, doctors.router, appointments.router,
               clinical.router, admin.router, queue.router, orders.router, sms.router):
    app.include_router(router, prefix="/api/v1")
app.include_router(super_admin.router)

@app.get("/")
def root():
    return {"name": "Medical Management System", "docs": "/docs"}

@app.get("/health")
def health():
    return {"status": "ok"}
