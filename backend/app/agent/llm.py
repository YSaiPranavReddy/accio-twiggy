from __future__ import annotations

import logging
from typing import Any

from app.agent.fault_context import get_active_fault
from app.config import get_settings

logger = logging.getLogger(__name__)


class InjectedFaultError(RuntimeError):
    """Typed marker exception raised exclusively by request-local Chaos fault hooks."""

    is_injected_fault: bool = True

    def __init__(self, msg: str, status_code: int = 503):
        super().__init__(msg)
        self.status_code = status_code


class _InjectedFaultBound:
    def __init__(self, provider: str, event: str):
        self.provider = provider
        self.event = event

    def stream(self, _messages):
        if self.event == "slow_provider":
            err = InjectedFaultError(f"Injected timeout at {self.provider} boundary", status_code=504)
            raise err
        raise InjectedFaultError(f"Injected 503 unavailable at {self.provider} boundary", status_code=503)


class _InjectedFaultModel:
    def __init__(self, provider: str, event: str):
        self.provider = provider
        self.event = event

    def bind_tools(self, _tools):
        return _InjectedFaultBound(self.provider, self.event)


def _wrap_candidates_for_fault(candidates: list[tuple[str, Any]]) -> list[tuple[str, Any]]:
    fault = get_active_fault()
    if not fault or fault.event == "normal_control":
        return candidates
    wrapped: list[tuple[str, Any]] = []
    for pname, model in candidates:
        low = pname.lower()
        if fault.event == "gemini_unavailable" and "gemini" in low:
            fault.injected_count += 1
            fault.record_step("llm_primary", pname, "injected", "503 unavailable before network call")
            wrapped.append((pname, _InjectedFaultModel(pname, "gemini_unavailable")))
        elif fault.event == "slow_provider" and "gemini" in low:
            fault.injected_count += 1
            fault.record_step("llm_primary", pname, "injected", "timeout before network call")
            wrapped.append((pname, _InjectedFaultModel(pname, "slow_provider")))
        elif fault.event == "both_providers_unavailable":
            fault.injected_count += 1
            fault.record_step("llm_provider", pname, "injected", "503 unavailable before network call")
            wrapped.append((pname, _InjectedFaultModel(pname, "both_providers_unavailable")))
        else:
            wrapped.append((pname, model))
    return wrapped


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

    # For Chaos Mode when no keys are configured, still expose typed injected slots so the
    # request-local fault hook exercises the real fallback path with zero network traffic.
    fault = get_active_fault()
    if fault and fault.event == "both_providers_unavailable" and not candidates:
        candidates = [
            (f"gemini:{settings.gemini_model}", None),
            (f"groq:{settings.groq_model}", None),
        ]

    return _wrap_candidates_for_fault(candidates)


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
