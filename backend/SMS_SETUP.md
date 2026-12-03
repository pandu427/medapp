# SMS notifications

SMS is sent by the FastAPI backend, so Android, iOS, and web clients use the same service. Configure a Twilio account on the backend; never place provider credentials in an app build.

Set these backend environment variables (or values in `backend/.env`):

```text
SMS_ENABLED=true
TWILIO_ACCOUNT_SID=AC...
TWILIO_AUTH_TOKEN=...
TWILIO_FROM_NUMBER=+1...
```

Appointment booking records confirmation messages for the patient and doctor when their profiles contain mobile numbers. A patient reminder is queued for 24 hours before the appointment when there is enough lead time. Add a cron task or equivalent worker that runs `cd backend && ./venv/bin/python scripts/send_due_sms.py` every minute to process due reminders. Without the worker, reminders remain queued. Without Twilio configuration, all messages remain queued and no SMS is sent.

Clinic admins can review the clinic-scoped SMS history and send a one-off message from the Admin overview. The API currently reports provider acceptance as `SENT`; delivery receipts, provider credit balances, rescheduling/cancellation events, follow-up reminders, and daily doctor summaries require provider callbacks and additional event sources before they can be reported accurately.
