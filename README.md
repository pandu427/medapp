# Medical Management System

Single-clinic starter based on the uploaded Medical Application SRS.

## Stack
- Frontend: Expo + React Native + React Native Web + TypeScript
- Backend: FastAPI + SQLAlchemy 2 + Pydantic
- Database: PostgreSQL
- Live queue: WebSockets
- Authentication: JWT access tokens + password hashing
- Roles: SUPER_ADMIN, CLINIC_ADMIN, PATIENT, RECEPTIONIST, DOCTOR, STORE_MANAGER

## Included SRS workflows
- Patient profile, BMI, doctor directory, appointment booking, history
- Patient medicine and care-item ordering with a flat ₹70 delivery charge. GPS capture and distance-based pricing are not required.
- Receptionist roster, walk-ins, vitals and queue
- Doctor queue, consultation notes, prescriptions and investigations
- Appointment states: SCHEDULED, WAITING_FOR_DOCTOR, IN_PROGRESS, ROUTED_TO_LAB, COMPLETED
- Admin user management starter endpoints

This is a development starter, not a production-certified medical system. Before handling real patient data, complete a security review, privacy/legal review, clinical validation, backups, monitoring, and penetration testing. The symptom checker is intentionally not implemented as autonomous diagnosis/triage.

## Requirements
- Python 3.11+
- Node.js 20+
- Docker Desktop (recommended)
- Expo Go for initial mobile testing

## 1. Start PostgreSQL and Redis
From the project root:
```bash
docker compose up -d db redis
```

## 2. Start the backend
```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn app.main:app --reload
```
API: http://localhost:8000
Swagger: http://localhost:8000/docs

The backend creates starter tables on startup. For production, use Alembic migrations rather than `create_all`.

Open `/clinic-admin-setup`, select an active hospital that does not yet have an
administrator, and create its first admin account. Each hospital can claim this setup once. After signing in, use
**Create user** in the admin workspace to add patients, doctors, clinic admins,
or receptionists. Patients can also register from the sign-in screen.
Clinic admins can activate or deactivate accounts within their hospital from
Team & access or Patients; they cannot deactivate their own account.
Patient registration does not require a hospital. After sign-in or registration,
patients choose their hospital from the patient dashboard; the account is then
linked to that hospital for future sign-ins. Before choosing one, patients can
return to sign-in from the hospital chooser. After selection, they can use the
dashboard header to return to the hospital list and choose a different hospital.
Clinic admins can create a **Store Manager** account for patient-store catalog
and order management. The manager uses the Store Manager dashboard; admins can
view the patient-store catalog in its separate read-only screen.
Clinic admins can also create another clinic administrator from the dedicated
**Create admin user** screen; the new account is assigned to the same hospital.

For role separation, administrator pages are not linked from the patient sign-in
screen. Open `/clinic-admin-setup` for first-time hospital setup and
`/super-admin-login` for Super Admin access.

Admin password recovery uses email. Configure `SMTP_HOST`, `SMTP_PORT`,
`SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM_EMAIL`, and `SMTP_STARTTLS` in
`backend/.env` for your mail provider, then restart the backend. The recovery
code expires after 15 minutes. Without SMTP settings, the recovery request
cannot deliver a code.

Patient medicine orders support Cash on Delivery and generic UPI app payments.
Store Managers configure the clinic's UPI ID in the Store Manager dashboard.
Patients can open their installed UPI app to pay the order amount; the payment
remains pending until the Store Manager confirms receipt in the clinic account.
UPI payments are not automatically verified. Cash-on-delivery orders can be
marked paid by the Store Manager after cash is received.

## Backend-only Super Admin

Super Admins have no frontend screens or controls. Create the account through
the deployment seed command after setting `SUPER_ADMIN_NAME`,
`SUPER_ADMIN_EMAIL`, and a unique `SUPER_ADMIN_PASSWORD` of at least 12
characters in the backend environment:

```bash
cd backend
python -m scripts.seed_super_admin
```

The separate API is rooted at `/api/super-admin`. Login with
`POST /api/super-admin/login`; pass its bearer token to the hospital list,
create, detail, and status endpoints. Hospital create accepts
`{"hospital_name":"Apollo Hospital"}`. Status updates accept
`{"status":"ACTIVE"}` or `{"status":"INACTIVE"}`. Hospital creation and
status changes are recorded in `super_admin_audit_logs`.

Select a hospital in the Super Admin dashboard to view its counts and users,
and create a hospital administrator or other staff account assigned to that
hospital. These operations use `GET /api/super-admin/hospitals/{id}/overview`,
`GET /api/super-admin/hospitals/{id}/users`, and
`POST /api/super-admin/hospitals/{id}/users` with `full_name`, `email`,
`password`, and a staff `role` such as `CLINIC_ADMIN` or `DOCTOR`. Existing
hospital-admin data access is scoped through each user's `clinic_id`, which
serves as the hospital assignment.

## 3. Start Expo
```bash
cd frontend
npm install
cp .env.example .env
npx expo start
```
- Web: press `w` or run `npx expo start --web`
- Android/iOS: scan the QR code using Expo Go.
- Physical device: set `EXPO_PUBLIC_API_URL` to your computer's LAN IP, e.g. `http://192.168.1.20:8000`.
- Android emulator commonly uses `http://10.0.2.2:8000`.
- iOS simulator can use `http://localhost:8000`.

## 4. Build and run Android in Android Studio

The Android native project is in `frontend/android`. Install Android Studio with
the Android SDK, Android SDK Platform Tools, and an Android emulator image. Use
a JDK supported by the project's Gradle Android plugin (JDK 17 is recommended).

1. Start the backend using the instructions above.
2. Before launching from Android Studio, forward the backend port to the
   emulator with `adb reverse tcp:8000 tcp:8000`. The `npm run android` command
   from `frontend` sets up this forwarding automatically. Emulator API requests
   then use `http://localhost:8000`; physical phones use the computer's LAN IP.
   Set `EXPO_PUBLIC_API_URL` only when connecting to a different backend host.
3. Open Android Studio, choose **Open**, and select `frontend/android`. Let Gradle
   sync, select an emulator or connected device, then click **Run** for the
   `app` configuration.
4. To build a debug APK from a terminal, run from `frontend/android`:

   ```bash
   ./gradlew assembleDebug
   ```

   The APK is written to
   `frontend/android/app/build/outputs/apk/debug/app-debug.apk`. Install it on an
   attached device with `./gradlew installDebug` or use Android Studio's Run
   button.

For JavaScript changes, keep Expo's Metro bundler running from `frontend` with
`npx expo start --dev-client`. The Android app uses this development server when
running a debug build. A release build needs a production API URL and a release
signing key; the checked-in debug signing setup is only for local development.

## API overview
- `POST /api/v1/auth/login`
- `GET /api/v1/auth/hospitals`
- `POST /api/v1/auth/select-hospital` (patients)
- `POST /api/v1/auth/setup-admin` (first account only)
- `GET /api/v1/auth/me`
- `GET/POST /api/v1/patients`
- `GET/POST /api/v1/doctors`
- `GET /api/v1/admin/overview`
- `GET /api/v1/admin/users`
- `POST /api/v1/admin/staff`
- `PATCH /api/v1/admin/users/{id}/status`
- `GET /api/v1/admin/audit-logs`
- `GET/POST /api/v1/appointments/manage` (clinic admins and receptionists)
- `GET /api/v1/appointments/doctor/dashboard?day=YYYY-MM-DD` (doctors)
- `GET/POST /api/v1/appointments`
- `POST /api/v1/appointments/{id}/transition`
- `POST /api/v1/visits/{id}/vitals`
- `POST /api/v1/consultations`
- `POST /api/v1/prescriptions`
- `POST /api/v1/investigations`
- `GET /api/v1/orders/catalog` (patients)
- `GET /api/v1/orders/delivery-quote` (patients; returns the flat ₹70 delivery charge)
- `GET /api/v1/orders/admin/products` (clinic admins and Store Managers)
- `POST /api/v1/orders/admin/products` (Store Managers)
- `GET/POST /api/v1/orders` (patients)
- `GET /api/v1/orders/admin?page=1&page_size=50` (Store Managers)
- `GET /api/v1/orders/payment-settings` (patients; get the clinic UPI ID)
- `GET/PUT /api/v1/orders/admin/payment-settings` (Store Managers; configure the clinic UPI ID)
- `PATCH /api/v1/orders/admin/{order_id}/status` (Store Managers)
- `POST /api/v1/orders/admin/{order_id}/payments` (Store Managers; record payment)
- `GET /api/v1/queue/{clinic_id}`
- `WS /ws/queue/{clinic_id}`

## Notes
- This starter uses one clinic ID for a single-clinic deployment. Clinic scoping should still be enforced in every query.
- SMS, push delivery, file upload malware scanning, e-prescription signing, and external lab integrations are integration points, not live payment/clinical services. Generic UPI transfers require manual confirmation by the Store Manager.
- Never put secrets in source control. Set a unique JWT secret before deployment.
