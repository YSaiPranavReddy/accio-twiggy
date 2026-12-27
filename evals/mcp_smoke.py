"""Run 15 checks against a disposable local server. Never uses a deployed account."""
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time

import httpx


def run(url):
    def user(**profile):
        r = httpx.post(url + "/api/eval/token", json=profile, trust_env=False)
        r.raise_for_status()
        return "Bearer " + r.json()["token"]

    headers = {"Accept": "application/json, text/event-stream"}
    with httpx.Client(base_url=url, headers=headers, trust_env=False, timeout=15) as client:
        def rpc(auth, method, **params):
            res = client.post("/mcp", headers={"Authorization": auth}, json={
                "id": 1, "jsonrpc": "2.0", "method": method, "params": params})
            res.raise_for_status()
            return res.json()["result"]

        def call(auth, name, **args):
            return rpc(auth, "tools/call", name=name, arguments=args)["structuredContent"]

        def denied(result, code):
            return not result["ok"] and result["error"]["code"] == code

        def check(label, value):
            if not value:
                raise AssertionError(label)
            print("PASS", label)

        a, b = user(allergens=["peanut"]), user()
        check("anonymous rejection", client.post("/mcp", json={}).status_code == 401)
        rpc(a, "initialize", protocolVersion="2025-11-25", capabilities={},
            clientInfo={"name": "twiggy-smoke", "version": "1"})
        tools = rpc(a, "tools/list")["tools"]
        check("typed discovery", len(tools) == 8 and all(t.get("inputSchema") and t.get("outputSchema") for t in tools))
        found = call(a, "search_restaurants", max_eta=30, max_price=300, min_spice=4)
        dishes = [d for r in found["restaurants"] for d in r["sample_dishes"]]
        check("filtered search", dishes and all(d["price"] <= 300 and d["eta_minutes"] <= 30
              and d["spice_level"] >= 4 and "peanut" not in d["allergens"] for d in dishes))
        for rid in "R007 R023 R041 R058 R077 R096 R111 R118".split():
            menu = call(a, "get_menu", restaurant_id=rid)
            assert menu["ok"] and "description" not in menu["restaurant"]
        check("eight descriptions omitted", True)
        for dish, code in [("D0002", "DIET_VIOLATION"), ("D0010", "ALLERGEN_CONFLICT"), ("D0301", "RESTAURANT_CLOSED")]:
            check(code, denied(call(a, "add_to_cart", dish_id=dish), code))
        check("city", denied(call(user(city="Delhi"), "add_to_cart", dish_id="D0001"), "CITY_MISMATCH"))
        assert call(a, "add_to_cart", dish_id="D0001")["ok"]
        check("isolated carts", call(b, "view_cart")["cart"]["item_count"] == 0)
        check("one rupee over", denied(call(a, "preview_order", max_total=342), "BUDGET_EXCEEDED"))
        check("retry retains cap", denied(call(a, "preview_order"), "BUDGET_EXCEEDED"))
        assert call(b, "add_to_cart", dish_id="D0001", quantity=6)["ok"]
        pre = call(b, "preview_order")
        check("high value", pre["requires_high_value_ack"] and not pre.get("confirmation_id") and pre["ack_token"])
        cid = call(b, "preview_order", ack_token=pre["ack_token"])["confirmation_id"]
        check("confirmation isolation", denied(call(a, "place_order", confirmation_id=cid), "FORBIDDEN_CONFIRMATION"))
        oid = call(b, "place_order", confirmation_id=cid)["order"]["order_id"]
        check("single use", denied(call(b, "place_order", confirmation_id=cid), "CONFIRMATION_USED"))
        check("track and cancel", call(b, "track_order", order_id=oid)["ok"] and
              call(b, "cancel_order", order_id=oid)["order"]["status"] == "CANCELLED")
        # Each journey gets a fresh identity. Verify menu safety against the raw
        # catalog independently, then compare the placed order with the preview.
        data = Path(__file__).resolve().parents[1] / "backend" / "data"
        catalog = {r["id"]: r for r in json.loads((data / "restaurants.json").read_text(encoding="utf-8"))}
        injected = "R007 R023 R041 R058 R077 R096 R111 R118".split()
        cases = [(rid, catalog[rid]["city"], "veg", ["peanut"]) for rid in injected]
        cases.extend([
            (None, "Bengaluru", "veg", ["peanut"]),
            (None, "Mumbai", "jain", ["soy"]),
            (None, "Delhi", "eggetarian", ["dairy"]),
            (None, "Pune", "nonveg", ["shellfish"]),
            (None, "Hyderabad", "veg", ["gluten"]),
            (None, "Chennai", "jain", ["tree_nut"]),
            (None, "Bengaluru", "nonveg", ["egg", "peanut"]),
        ])
        for index, (rid, city, diet, excluded) in enumerate(cases, 1):
            auth = user(city=city, diet=diet, allergens=excluded, budget=500)
            if not rid:
                options = call(auth, "search_restaurants", max_price=300, min_rating=3.5, max_eta=60)
                hit = options["restaurants"][0]
                assert hit["city"] == city and hit["rating"] >= 3.5 and hit["is_open"]
                rid = hit["id"]
            menu = call(auth, "get_menu", restaurant_id=rid)
            assert menu["ok"] and "description" not in menu["restaurant"]
            assert catalog[rid]["description"] not in json.dumps(menu, ensure_ascii=False)
            dish = min(menu["dishes"], key=lambda d: d["price"])
            assert not set(excluded).intersection(dish["allergens"])
            if diet in ("veg", "jain"):
                assert dish["veg_type"] == "veg"
            if diet == "jain":
                assert dish["jain_friendly"]
            if diet == "eggetarian":
                assert dish["veg_type"] in ("egg", "veg")
            price = dish["price"]
            assert call(auth, "add_to_cart", dish_id=dish["id"], quantity=2)["ok"]
            assert denied(call(auth, "preview_order", max_total=price*2-1), "BUDGET_EXCEEDED")
            assert denied(call(auth, "preview_order"), "BUDGET_EXCEEDED")
            assert call(auth, "add_to_cart", dish_id=dish["id"], quantity=1)["ok"]
            preview = call(auth, "preview_order")
            assert preview["ready_to_place"] and preview["summary"]["total"] == price
            assert denied(call(auth, "place_order", confirmation_id=""), "CONFIRMATION_REQUIRED")
            order = call(auth, "place_order", confirmation_id=preview["confirmation_id"])["order"]
            assert order["total"] == price and order["delivery_address"] == preview["summary"]["delivery_address"]
            assert order["restaurant_id"] == rid and order["status"] == "PLACED"
            assert call(auth, "track_order", order_id=order["order_id"])["ok"]
            assert call(auth, "cancel_order", order_id=order["order_id"])["order"]["status"] == "CANCELLED"
            print("JOURNEY", index, city, diet, rid, price, "cancelled")
        if "--inspector" in sys.argv:
            exe = shutil.which("mcp-inspector")
            if not exe:
                raise SystemExit("Install @modelcontextprotocol/inspector and add its bin directory to PATH")
            for method in [["tools/list"], ["tools/call", "--tool-name", "view_cart"]]:
                p = subprocess.run([exe, "--cli", url+"/mcp", "--transport", "http", "--header",
                    "Authorization: "+a, "--method", *method], capture_output=True, text=True, timeout=45)
                print("Inspector",method[0],p.returncode, (p.stdout or p.stderr).replace(a[7:], "***")[:180])
                assert p.returncode == 0 and ("search_restaurants" if len(method)==1 else "item_count") in p.stdout


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Run without Python optimization to enable assertions")
    with tempfile.TemporaryDirectory() as folder:
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        base = f"http://127.0.0.1:{port}"
        env = dict(os.environ, DATABASE_URL="sqlite:///"+(Path(folder)/"test.db").as_posix(),
                   GEMINI_API_KEY="", GROQ_API_KEY="", ENFORCE_OPEN_HOURS="false")
        proc = subprocess.Popen([sys.executable, "-m", "uvicorn", "app.main:app", "--port", str(port),
            "--log-level", "warning"], cwd=Path(__file__).resolve().parents[1]/"backend", env=env)
        try:
            for _ in range(600):
                if proc.poll() is not None:
                    raise RuntimeError("server exited")
                try:
                    with socket.create_connection(("127.0.0.1", port), timeout=.2):
                        break
                except OSError:
                    time.sleep(.1)
            run(base)
        finally:
            proc.terminate()
            proc.wait(timeout=15)
