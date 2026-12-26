from __future__ import annotations

import argparse
import sys
from pathlib import Path

# Allow running directly as `python backend/scripts/cleanup_demo_accounts.py`
BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.db import get_session_factory, init_db  # noqa: E402
from app.services.users import cleanup_expired_eval_accounts  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="Delete expired eval/demo accounts and stale tokens/confirmations.")
    parser.add_argument("--max-age-hours", type=int, default=24, help="Delete eval accounts older than N hours.")
    parser.add_argument("--dry-run", action="store_true", help="Count matching rows without deleting them.")
    args = parser.parse_args()

    init_db()
    db = get_session_factory()()
    try:
        stats = cleanup_expired_eval_accounts(db, max_age_hours=args.max_age_hours, dry_run=args.dry_run)
        prefix = "[DRY RUN] " if args.dry_run else ""
        print(
            f"{prefix}Cleanup complete (max_age_hours={args.max_age_hours}): "
            f"eval_users={stats['eval_users']} stale_tokens={stats['stale_tokens']} "
            f"expired_confirmations={stats['expired_confirmations']}"
        )
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    raise SystemExit(main())
