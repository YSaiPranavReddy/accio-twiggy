from __future__ import annotations

import logging
from typing import Any

from app.config import get_settings

logger = logging.getLogger(__name__)


def build_llm_candidates() -> list[tuple[str, Any]]:
    """Build ordered list of (provider_name, chat_model) candidates: Gemini primary, Groq fallback."""
    settings = get_settings()
    candidates: list[tuple[str, Any]] = []

    if settings.gemini_api_key:
        try:
            from langchain_google_genai import ChatGoogleGenerativeAI

            candidates.append(
                (
                    f"gemini:{settings.gemini_model}",
                    ChatGoogleGenerativeAI(
                        model=settings.gemini_model,
                        google_api_key=settings.gemini_api_key,
                        timeout=settings.llm_timeout_seconds,
                        max_retries=1,
                    ),
                )
            )
        except Exception as exc:
            logger.warning("Failed to initialize Gemini LLM: %s", exc)

    if settings.groq_api_key:
        try:
            from langchain_groq import ChatGroq

            candidates.append(
                (
                    f"groq:{settings.groq_model}",
                    ChatGroq(
                        model=settings.groq_model,
                        api_key=settings.groq_api_key,
                        temperature=0.1,
                        request_timeout=settings.llm_timeout_seconds,
                        max_retries=1,
                    ),
                )
            )
        except Exception as exc:
            logger.warning("Failed to initialize Groq LLM: %s", exc)

    return candidates


def estimate_cost_usd(provider: str, input_tokens: int, output_tokens: int) -> float:
    """Verified USD per-1M-token pricing (checked 2026-12-22):

    - gemini-3.5-flash-lite: $0.30 input / $2.50 output per 1M tokens
    - openai/gpt-oss-120b (Groq): $0.33 input / $0.71 output per 1M tokens
    """
    p = provider.lower()
    if "gemini-3.5-flash-lite" in p:
        return (input_tokens * 0.30 + output_tokens * 2.50) / 1_000_000
    if "gemini" in p:
        return (input_tokens * 0.30 + output_tokens * 2.50) / 1_000_000
    if "gpt-oss-120b" in p:
        return (input_tokens * 0.33 + output_tokens * 0.71) / 1_000_000
    if "groq" in p:
        return (input_tokens * 0.33 + output_tokens * 0.71) / 1_000_000
    return 0.0
