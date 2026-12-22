from __future__ import annotations

from dataclasses import dataclass


@dataclass
class AppError(Exception):
    code: str
    message: str
    suggestion: str = ""
    http_status: int = 400
    extra: dict | None = None

    def to_dict(self) -> dict:
        data: dict = {
            "code": self.code,
            "message": self.message,
            "suggestion": self.suggestion,
        }
        if self.extra:
            data.update(self.extra)
        return data

    def __str__(self) -> str:
        return f"{self.code}: {self.message}"
