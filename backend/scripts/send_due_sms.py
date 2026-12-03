"""Run periodically (for example once per minute) to deliver scheduled SMS reminders."""
from datetime import datetime

from app.database import SessionLocal
from app.models import SmsMessage
from app.sms import deliver_sms


def main():
    with SessionLocal() as db:
        due = (db.query(SmsMessage).filter(SmsMessage.status == "QUEUED",
                SmsMessage.scheduled_for.is_not(None),
                SmsMessage.scheduled_for <= datetime.utcnow())
                .order_by(SmsMessage.scheduled_for.asc()).limit(100).all())
        for item in due:
            deliver_sms(item, db)
        db.commit()
        print(f"Processed {len(due)} due SMS reminders")


if __name__ == "__main__":
    main()
