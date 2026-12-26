from __future__ import annotations

import json

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.agent.graph import run_chat_turn
from app.api.deps import get_current_user
from app.config import get_settings
from app.db import get_db, get_session_factory
from app.models import ChatMessage, ChatSession, User
from app.schemas.api import ChatConfirmRequest, ChatRequest
from app.services.errors import AppError
from app.services.rate_limit import check_rate_limit

router = APIRouter(prefix="/api/chat", tags=["chat"])


def _get_or_create_session(db: Session, user: User, session_id: str | None) -> ChatSession:
    if session_id:
        s = db.scalar(select(ChatSession).where(ChatSession.id == session_id, ChatSession.user_id == user.id))
        if not s:
            raise AppError("SESSION_NOT_FOUND", "Chat session not found.", http_status=404)
        return s
    s = ChatSession(user_id=user.id, title="New order chat")
    db.add(s)
    db.commit()
    db.refresh(s)
    return s


def _sse(event_name: str, data: dict) -> str:
    return f"event: {event_name}\ndata: {json.dumps(data, default=str)}\n\n"


@router.get("/sessions")
def list_sessions(user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    sessions = db.scalars(
        select(ChatSession)
        .where(ChatSession.user_id == user.id)
        .order_by(ChatSession.updated_at.desc())
        .limit(30)
    ).all()
    return {
        "sessions": [
            {
                "id": s.id,
                "title": s.title,
                "has_pending_confirmation": bool(s.pending_confirmation_id or s.pending_ack_token),
                "requires_high_value_ack": bool(s.pending_ack_token),
                "updated_at": s.updated_at.isoformat() if s.updated_at else None,
            }
            for s in sessions
        ]
    }


@router.get("/sessions/{session_id}")
def get_session(session_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)) -> dict:
    s = db.scalar(select(ChatSession).where(ChatSession.id == session_id, ChatSession.user_id == user.id))
    if not s:
        raise AppError("SESSION_NOT_FOUND", "Chat session not found.", http_status=404)
    msgs = db.scalars(
        select(ChatMessage).where(ChatMessage.session_id == s.id).order_by(ChatMessage.created_at.asc())
    ).all()
    return {
        "session": {
            "id": s.id,
            "title": s.title,
            "has_pending_confirmation": bool(s.pending_confirmation_id or s.pending_ack_token),
            "requires_high_value_ack": bool(s.pending_ack_token),
            "pending_summary": s.pending_summary,
        },
        "messages": [
            {
                "id": m.id,
                "role": m.role,
                "content": m.content,
                "tool_trace": m.tool_trace or [],
                "meta": m.meta or {},
                "created_at": m.created_at.isoformat() if m.created_at else None,
            }
            for m in msgs
        ],
    }


@router.post("")
def chat_stream(payload: ChatRequest, user: User = Depends(get_current_user)):
    """Stream Genie agent replies, tool calls, cart updates, and confirmation prompts via SSE."""
    check_rate_limit("chat", user.id, get_settings().rate_limit_chat_per_min)
    db_init = get_session_factory()()
    try:
        session = _get_or_create_session(db_init, user, payload.session_id)
        sid = session.id
    finally:
        db_init.close()

    uid = user.id
    msg = payload.message

    def event_generator():
        db = get_session_factory()()
        try:
            u = db.get(User, uid)
            s = db.get(ChatSession, sid)
            if not u or not s:
                yield _sse("error", {"message": "Session or user missing"})
                return
            for ev in run_chat_turn(db, u, s, msg):
                yield _sse(ev["event"], ev["data"])
        finally:
            db.close()

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/confirm")
def chat_confirm(payload: ChatConfirmRequest, user: User = Depends(get_current_user)):
    """Confirm or cancel a pending order preview directly from the UI Confirm button."""
    check_rate_limit("chat", user.id, get_settings().rate_limit_chat_per_min)
    db_init = get_session_factory()()
    try:
        session = db_init.scalar(
            select(ChatSession).where(ChatSession.id == payload.session_id, ChatSession.user_id == user.id)
        )
        if not session:
            raise AppError("SESSION_NOT_FOUND", "Chat session not found.", http_status=404)
        if payload.action == "cancel":
            session.pending_confirmation_id = None
            session.pending_ack_token = None
            session.pending_max_total = None
            session.pending_summary = None
            db_init.add(
                ChatMessage(
                    session_id=session.id,
                    role="assistant",
                    content="Okay, I've cancelled the pending confirmation. Your cart is untouched — what would you like to change?",
                    tool_trace=[],
                )
            )
            db_init.commit()
            return {"ok": True, "action": "cancelled"}
        sid = session.id
    finally:
        db_init.close()

    uid = user.id

    def event_generator():
        db = get_session_factory()()
        try:
            u = db.get(User, uid)
            s = db.get(ChatSession, sid)
            if not u or not s:
                yield _sse("error", {"message": "Session or user missing"})
                return
            for ev in run_chat_turn(db, u, s, "confirm"):
                yield _sse(ev["event"], ev["data"])
        finally:
            db.close()

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
