"""Configuration for the RevokeLab local controller.

Loads the root ``RevokeLab/.env`` no matter whether the process starts in
``RevokeLab/`` or ``RevokeLab/controller/``.
"""

from __future__ import annotations

import os
from pathlib import Path

from dotenv import load_dotenv

CONTROLLER_DIR = Path(__file__).resolve().parents[1]
PROJECT_ROOT = CONTROLLER_DIR.parent
ENV_PATH = PROJECT_ROOT / ".env"

load_dotenv(ENV_PATH, override=False)

SUPABASE_URL = (os.getenv("SUPABASE_URL") or "").strip().strip('"').strip("'")
SUPABASE_ANON_KEY = (os.getenv("SUPABASE_ANON_KEY") or "").strip().strip('"').strip("'")
SUPABASE_SERVICE_ROLE_KEY = (
    (os.getenv("SUPABASE_SERVICE_ROLE_KEY") or "").strip().strip('"').strip("'")
)

TARGET_EMAIL = os.getenv("REVOKELAB_TARGET_EMAIL", "alice@revokelab.test").strip()
TARGET_PASSWORD = os.getenv("REVOKELAB_TARGET_PASSWORD", "TestPass123!").strip()
CONTROL_EMAIL = os.getenv("REVOKELAB_CONTROL_EMAIL", "bob@revokelab.test").strip()
CONTROL_PASSWORD = os.getenv("REVOKELAB_CONTROL_PASSWORD", "TestPass123!").strip()

PROJECT_NAME = os.getenv("REVOKELAB_PROJECT_NAME", "Project Alpha").strip()

DB_PATH = Path(
    os.getenv("REVOKELAB_DB_PATH", str(CONTROLLER_DIR / "revokelab_local.db"))
).resolve()
DATABASE_URL = f"sqlite+aiosqlite:///{DB_PATH.as_posix()}"

DEFAULT_CUTOFF_SECONDS = 1.5
DEFAULT_OBSERVATION_SECONDS = 2.5
DEFAULT_CONCURRENCY = 5
REALTIME_SETTLE_SECONDS = 1.2
REVOCATION_NOTICE_TIMEOUT_SECONDS = 2.0

SECURITY_MODES = ("strict_rls", "vulnerable_public_stream", "cached_ttl_sim")
EXPERIMENT_MODES = ("standard", "zombie_token", "blast_radius")


def missing_settings() -> list[str]:
    """Return the names of the required Supabase settings that are not set."""
    required = {
        "SUPABASE_URL": SUPABASE_URL,
        "SUPABASE_ANON_KEY": SUPABASE_ANON_KEY,
        "SUPABASE_SERVICE_ROLE_KEY": SUPABASE_SERVICE_ROLE_KEY,
    }
    return [name for name, value in required.items() if not value]


def credentials_configured() -> bool:
    return not missing_settings()
