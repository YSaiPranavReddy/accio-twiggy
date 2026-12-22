from __future__ import annotations

from app.agent.graph import is_strict_confirmation, run_chat_turn
from app.agent.mcp_client import build_langchain_tools
from app.db import get_session_factory
from app.models import ChatSession, User
from app.services import commerce


def test_llm_never_gets_place_order_tool(make_eval_user):
    user, _headers = make_eval_user()
    tools = build_langchain_tools(user["user_id"])
    names = {t.name for t in tools}
    assert "place_order" not in names
    assert "preview_order" in names
    assert "search_restaurants" in names
    assert "add_to_cart" in names


def test_strict_confirmation_matcher():
    for phrase in ["yes", "Yes!", "CONFIRM", "haan", "ha", "yep", "place order", "go ahead"]:
        assert is_strict_confirmation(phrase) is True, f"Should match: {phrase}"

    for phrase in ["make it two", "swap the paneer", "yes but remove onions", "maybe", "no", "cancel"]:
        assert is_strict_confirmation(phrase) is False, f"Should NOT match: {phrase}"


def test_confirmation_turn_places_order_without_llm(app_and_client, make_eval_user):
    _app, _client = app_and_client
    u_data, _h = make_eval_user(diet="nonveg", city="Bengaluru", budget=1000)

    db = get_session_factory()()
    try:
        user = db.get(User, u_data["user_id"])
        menu = commerce.get_menu(db, user, restaurant_id="R001")
        did = menu["dishes"][0]["id"]
        commerce.add_to_cart(db, user, dish_id=did, quantity=1)
        prev = commerce.preview_order(db, user)
        assert prev["confirmation_id"]

        session = ChatSession(
            user_id=user.id,
            title="Test confirm",
            pending_confirmation_id=prev["confirmation_id"],
            pending_summary=prev["summary"],
        )
        db.add(session)
        db.commit()
        db.refresh(session)

        events = list(run_chat_turn(db, user, session, "haan"))
        done = next(e["data"] for e in events if e["event"] == "done")
        assert done["placed_order"] is not None
        assert done["placed_order"]["restaurant_id"] == "R001"
    finally:
        db.close()
