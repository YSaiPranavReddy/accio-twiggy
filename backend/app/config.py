from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


BACKEND_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(BACKEND_DIR / ".env", REPO_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Database
    database_url: str = f"sqlite:///{(BACKEND_DIR / 'twiggy_genie.db').as_posix()}"

    # Dataset location: prefer backend/data (self-contained for Render rootDir=backend),
    # fall back to repo-root twiggy_genie_v1/
    data_dir: str = str(
        (BACKEND_DIR / "data") if (BACKEND_DIR / "data" / "restaurants.json").exists() else (REPO_ROOT / "twiggy_genie_v1")
    )

    # Domain rules
    eta_minutes_per_km: float = 3.0
    high_value_threshold: int = 2000
    confirmation_ttl_seconds: int = 300
    ack_token_ttl_seconds: int = 300
    token_ttl_days: int = 30
    enforce_open_hours: bool = False
    order_time_scale: float = 1.0
    max_agent_tool_calls: int = 8
    llm_timeout_seconds: float = 20.0
    weather_cache_ttl_seconds: int = 900  # 15 minutes per city
    eval_account_max_age_hours: int = 0  # 0 = disable automatic deletion on startup (manual CLI script still available)

    # In-memory rate limits (per minute)
    rate_limit_enabled: bool = True
    rate_limit_login_per_min: int = 10
    rate_limit_signup_per_min: int = 10
    rate_limit_eval_token_per_min: int = 60  # permissive for shared-IP automated evals
    rate_limit_chat_per_min: int = 20
    rate_limit_group_per_min: int = 10

    # LLM providers
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"
    groq_api_key: str = ""
    groq_model: str = "openai/gpt-oss-120b"

    # CORS
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def resolved_data_dir(self) -> Path:
        p = Path(self.data_dir)
        if not p.is_absolute():
            p = (BACKEND_DIR / p).resolve()
        return p


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
