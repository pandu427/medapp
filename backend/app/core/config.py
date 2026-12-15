from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import URL

class Settings(BaseSettings):
    database_url: str = "sqlite:///./medical_dev.db"
    postgres_user: str | None = None
    postgres_password: str | None = None
    postgres_host: str | None = None
    postgres_port: int | None = None
    postgres_db: str | None = None
    secret_key: str = "development-only-change-me"
    access_token_expire_minutes: int = 30
    cors_origins: str = "http://localhost:8081,http://localhost:19006"
    clinic_id: int = 1
    super_admin_name: str = ""
    super_admin_email: str = ""
    super_admin_password: str = ""
    ai_api_key: str = ""
    ai_model: str = ""
    ai_base_url: str = "https://api.openai.com/v1"
    sms_enabled: bool = False
    twilio_account_sid: str = ""
    twilio_auth_token: str = ""
    twilio_from_number: str = ""
    sms_default_country_code: str = "+91"
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from_email: str = ""
    smtp_starttls: bool = True
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    @property
    def allowed_origins(self):
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    @property
    def resolved_database_url(self):
        postgres_values = (self.postgres_user, self.postgres_password, self.postgres_host,
                           self.postgres_port, self.postgres_db)
        if all(value is not None for value in postgres_values):
            return URL.create(
                "postgresql+psycopg",
                username=self.postgres_user,
                password=self.postgres_password,
                host=self.postgres_host,
                port=self.postgres_port,
                database=self.postgres_db,
            )
        return self.database_url

settings = Settings()
