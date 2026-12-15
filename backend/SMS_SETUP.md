# SMS notifications

SMS is sent by the FastAPI backend, so Android, iOS, and web clients use the same service. Configure a Twilio account on the backend; never place provider credentials in an app build.

Set these backend environment variables (or values in `backend/.env`):

```text
SMS_ENABLED=true
TWILIO_ACCOUNT_SID=AC...
TWILIO_AUTH_TOKEN=...
TWILIO_FROM_NUMBER=+1...
SMS_DEFAULT_COUNTRY_CODE=+91
```

Forgot-password recovery sends a six-digit OTP directly through Twilio. The user must enter the email and mobile number saved on their account, verify the OTP, then create and confirm a new password. OTPs expire after 10 minutes, allow five verification attempts, and are stored only as a keyed hash. Successful verification issues a short-lived, single-use reset token. Require international-format mobile numbers for best results; local numbers are prefixed with `SMS_DEFAULT_COUNTRY_CODE`.

Users can set or update their recovery mobile number and change a temporary password from **Account security** after signing in. Super Admins can set a recovery number there as well. If the SMS provider is not configured, password recovery returns an explicit configuration error; it never exposes an OTP in the app or logs it to the clinic SMS history.

Appointment booking records confirmation messages for the patient and doctor when their records contain mobile numbers. Reception can enter a contact number for a walk-in patient when booking; registered patients use the number saved on their account. A patient reminder is queued for 24 hours before the appointment when there is enough lead time. Add a cron task or equivalent worker that runs `cd backend && ./venv/bin/python scripts/send_due_sms.py` every minute to process due reminders. Without the worker, reminders remain queued. Without Twilio configuration, all messages remain queued and no SMS is sent.

Clinic admins can review the clinic-scoped SMS history and send a one-off message from the Admin overview. The API currently reports provider acceptance as `SENT`; delivery receipts, provider credit balances, rescheduling/cancellation events, follow-up reminders, and daily doctor summaries require provider callbacks and additional event sources before they can be reported accurately.
