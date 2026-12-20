"""Adapter that drives Supabase Auth, PostgREST, Realtime and the chaos switch.

Two identities are kept strictly apart:

* the admin client (service role key) for revocation, banning and inspection;
* per-user anon clients with their own JWT for every probe, so RLS and
  Realtime enforcement are verified from the outside.
"""

from __future__ import annotations

import asyncio
import logging
import re
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable

from postgrest.exceptions import APIError
from supabase import acreate_client
from supabase._async.client import AsyncClient

from . import config

logger = logging.getLogger("revokelab.supabase")

ProbeResult = tuple[bool, int, float, int]  # has_access, rows, latency_ms, http_code


def _iso_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _elapsed_ms(start: float) -> float:
    return round((time.perf_counter() - start) * 1000.0, 2)


def _http_code_from_error(error: Exception) -> int:
    code = getattr(error, "code", None)
    if isinstance(code, (int, float)):
        return int(code)
    if isinstance(code, str):
        match = re.search(r"\b(\d{3})\b", code)
        if match:
            return int(match.group(1))
    text = f"{code or ''} {getattr(error, 'message', '')} {error}".lower()
    if "jwt" in text or "401" in text or "unauthorized" in text:
        return 401
    if "permission" in text or "403" in text or "rls" in text or "policy" in text:
        return 403
    if "timeout" in text or "connection" in text or "network" in text:
        return 503
    return 500


def _normalize_change(payload: Any) -> dict[str, Any]:
    """Flatten a realtime postgres-changes payload into a plain dict."""
    if not isinstance(payload, dict):
        try:
            payload = dict(payload)
        except Exception:  # pragma: no cover - defensive
            return {"raw": str(payload)}
    data = payload.get("data") if isinstance(payload.get("data"), dict) else None
    change = dict(data) if data is not None else dict(payload)
    if "ids" in payload and "ids" not in change:
        change["ids"] = payload["ids"]
    return change


def _safe_call(callback: Callable[[Any], Any] | None, argument: Any) -> None:
    if callback is None:
        return
    try:
        callback(argument)
    except Exception:  # pragma: no cover - a monitor must never kill the socket
        logger.exception("Realtime callback failed")


@dataclass
class AuthSession:
    email: str
    user_id: str
    access_token: str | None
    client: AsyncClient
    latency_ms: float = 0.0


@dataclass
class Subscription:
    label: str
    user_email: str
    channel: Any = None
    messages: list[dict[str, Any]] = field(default_factory=list)
    revocations: list[dict[str, Any]] = field(default_factory=list)
    subscribed_at: str = ""
    joined: bool = False


class CloudTargetAdapter:
    def __init__(self) -> None:
        self._admin: AsyncClient | None = None
        self._admin_lock = asyncio.Lock()
        self._project_id: str | None = None
        self._project_name: str | None = None

    # ------------------------------------------------------------------ admin
    async def _get_admin(self) -> AsyncClient:
        async with self._admin_lock:
            if self._admin is None:
                missing = config.missing_settings()
                if missing:
                    raise RuntimeError(
                        "Missing Supabase settings in .env: " + ", ".join(missing)
                    )
                self._admin = await acreate_client(
                    config.SUPABASE_URL, config.SUPABASE_SERVICE_ROLE_KEY
                )
            return self._admin

    async def get_project_id(self) -> str:
        if self._project_id:
            return self._project_id
        admin = await self._get_admin()
        response = await admin.table("projects").select("id,name").limit(1).execute()
        rows = response.data or []
        if not rows:
            raise RuntimeError("No project row found in public.projects")
        self._project_id = str(rows[0]["id"])
        self._project_name = rows[0].get("name") or config.PROJECT_NAME
        return self._project_id

    @property
    def project_name(self) -> str:
        return self._project_name or config.PROJECT_NAME

    # ----------------------------------------------------------------- health
    async def get_cloud_health(self) -> dict[str, Any]:
        start = time.perf_counter()
        result: dict[str, Any] = {
            "connected": False,
            "enforcement_mode": None,
            "updated_at": None,
            "project_id": None,
            "project_name": self.project_name,
            "latency_ms": 0.0,
            "error": None,
        }
        try:
            admin = await self._get_admin()
            response = (
                await admin.table("cloud_security_config")
                .select("*")
                .eq("id", 1)
                .limit(1)
                .execute()
            )
            result["latency_ms"] = _elapsed_ms(start)
            result["connected"] = True
            row = (response.data or [{}])[0]
            result["enforcement_mode"] = row.get("enforcement_mode")
            result["updated_at"] = row.get("updated_at")
            result["project_id"] = await self.get_project_id()
            result["project_name"] = self.project_name
        except Exception as error:
            result["latency_ms"] = _elapsed_ms(start)
            result["error"] = f"{type(error).__name__}: {error}"
        return result

    # ------------------------------------------------------------ chaos switch
    async def set_security_mode(self, mode: str) -> dict[str, Any]:
        if mode not in config.SECURITY_MODES:
            raise ValueError(
                f"Unknown security mode '{mode}'. Use one of {config.SECURITY_MODES}"
            )
        admin = await self._get_admin()
        start = time.perf_counter()
        response = (
            await admin.table("cloud_security_config")
            .update(
                {"enforcement_mode": mode, "updated_at": _iso_now()}
            )
            .eq("id", 1)
            .execute()
        )
        row = (response.data or [{}])[0]
        return {
            "mode": row.get("enforcement_mode", mode),
            "updated_at": row.get("updated_at"),
            "latency_ms": _elapsed_ms(start),
        }

    async def get_security_mode(self) -> dict[str, Any]:
        health = await self.get_cloud_health()
        return {
            "mode": health.get("enforcement_mode"),
            "connected": health.get("connected"),
            "latency_ms": health.get("latency_ms"),
            "error": health.get("error"),
        }

    # ------------------------------------------------------------------- auth
    async def authenticate_user(self, email: str, password: str) -> AuthSession:
        if not config.SUPABASE_URL or not config.SUPABASE_ANON_KEY:
            raise RuntimeError("Missing Supabase URL or anon key in .env")
        start = time.perf_counter()
        client = await acreate_client(config.SUPABASE_URL, config.SUPABASE_ANON_KEY)
        response = await client.auth.sign_in_with_password(
            {"email": email, "password": password}
        )
        if response.user is None:
            raise RuntimeError(f"Supabase did not return a user for {email}")
        token = response.session.access_token if response.session else None
        return AuthSession(
            email=email,
            user_id=str(response.user.id),
            access_token=token,
            client=client,
            latency_ms=_elapsed_ms(start),
        )

    # --------------------------------------------------------------- realtime
    async def subscribe_project_stream(
        self,
        client: AsyncClient,
        project_id: str,
        on_message_cb: Callable[[dict[str, Any]], Any] | None = None,
        on_revocation_cb: Callable[[dict[str, Any]], Any] | None = None,
        *,
        user_id: str | None = None,
        user_email: str | None = None,
        label: str = "user",
    ) -> Subscription:
        subscription = Subscription(
            label=label,
            user_email=user_email or "",
            subscribed_at=_iso_now(),
        )
        topic = f"proj-{project_id}-{label}-{int(time.time() * 1000)}"
        channel = client.channel(topic)

        def handle_message(payload: Any) -> None:
            envelope = {
                "payload": _normalize_change(payload),
                "received_at": _iso_now(),
            }
            subscription.messages.append(envelope)
            _safe_call(on_message_cb, envelope)

        def handle_member_change(payload: Any) -> None:
            change = _normalize_change(payload)
            new_row = change.get("new") or {}
            if not isinstance(new_row, dict) or new_row.get("status") != "revoked":
                return
            notice = {
                "type": "access_revoked",
                "user_email": subscription.user_email,
                "project_id": project_id,
                "revoked_at": new_row.get("revoked_at"),
                "message": (
                    "Access Revoked: Your access to "
                    f"{self.project_name} was removed."
                ),
            }
            subscription.revocations.append(
                {"payload": notice, "received_at": _iso_now()}
            )
            _safe_call(on_revocation_cb, notice)

        channel.on_postgres_changes(
            event="INSERT",
            schema="public",
            table="project_messages",
            filter=f"project_id=eq.{project_id}",
            callback=handle_message,
        )
        if user_id:
            channel.on_postgres_changes(
                event="UPDATE",
                schema="public",
                table="project_members",
                filter=f"user_id=eq.{user_id}",
                callback=handle_member_change,
            )

        await channel.subscribe()
        subscription.channel = channel
        subscription.joined = bool(getattr(channel, "is_joined", False))
        return subscription

    async def close_subscription(self, client: AsyncClient, sub: Subscription) -> None:
        if sub.channel is None:
            return
        try:
            await client.remove_channel(sub.channel)
        except Exception:  # pragma: no cover - socket already gone
            logger.debug("Could not remove channel %s", sub.label, exc_info=True)
        sub.channel = None
        sub.joined = False

    # ----------------------------------------------------------------- probes
    async def probe_rest_access(
        self, client: AsyncClient, project_id: str
    ) -> ProbeResult:
        start = time.perf_counter()
        try:
            response = (
                await client.table("projects")
                .select("*")
                .eq("id", project_id)
                .limit(1)
                .execute()
            )
            rows = len(response.data or [])
            latency = _elapsed_ms(start)
            return (rows > 0, rows, latency, 200 if rows > 0 else 403)
        except APIError as error:
            return (False, 0, _elapsed_ms(start), _http_code_from_error(error))
        except Exception as error:  # network outage, DNS, TLS ...
            logger.warning("REST probe failed: %s", error)
            return (False, 0, _elapsed_ms(start), _http_code_from_error(error))

    async def probe_auth_session(
        self, client: AsyncClient, access_token: str | None = None
    ) -> dict[str, Any]:
        """Ask the Auth server whether the current JWT still maps to a user."""
        start = time.perf_counter()
        try:
            response = await client.auth.get_user(access_token)
            user = getattr(response, "user", None)
            return {
                "valid": user is not None,
                "code": 200 if user is not None else 401,
                "latency_ms": _elapsed_ms(start),
                "error": None,
            }
        except Exception as error:
            status = getattr(error, "status", None)
            return {
                "valid": False,
                "code": int(status) if isinstance(status, int) else _http_code_from_error(error),
                "latency_ms": _elapsed_ms(start),
                "error": str(error),
            }

    # -------------------------------------------------------------- mutations
    async def revoke_membership(
        self, project_id: str, user_id: str
    ) -> dict[str, Any]:
        admin = await self._get_admin()
        revoked_at = _iso_now()
        start = time.perf_counter()
        response = (
            await admin.table("project_members")
            .update({"status": "revoked", "revoked_at": revoked_at})
            .eq("project_id", project_id)
            .eq("user_id", user_id)
            .execute()
        )
        latency = _elapsed_ms(start)
        row = (response.data or [{}])[0]
        return {
            "revoked_at": row.get("revoked_at") or revoked_at,
            "updated_rows": len(response.data or []),
            "latency_ms": latency,
            "http_status": 200,
        }

    async def suspend_global_account(self, user_id: str, ban: bool) -> dict[str, Any]:
        admin = await self._get_admin()
        start = time.perf_counter()
        attributes = {"ban_duration": "876000h" if ban else "none"}
        response = await admin.auth.admin.update_user_by_id(user_id, attributes)
        return {
            "banned": ban,
            "user_id": str(getattr(response.user, "id", user_id)),
            "latency_ms": _elapsed_ms(start),
        }

    async def inject_canary_message(
        self, project_id: str, canary_code: str
    ) -> dict[str, Any]:
        admin = await self._get_admin()
        start = time.perf_counter()
        response = (
            await admin.table("project_messages")
            .insert(
                {
                    "project_id": project_id,
                    "message_code": canary_code,
                    "content": (
                        "Post-revocation secret update "
                        f"[{canary_code}]"
                    ),
                }
            )
            .execute()
        )
        row = (response.data or [{}])[0]
        return {
            "canary_code": canary_code,
            "message_id": row.get("id"),
            "created_at": row.get("created_at"),
            "latency_ms": _elapsed_ms(start),
        }

    async def read_membership(
        self, access_token: str, project_id: str | None = None
    ) -> dict[str, Any]:
        """Validate a Supabase JWT and read its live membership row."""
        admin = await self._get_admin()
        try:
            response = await admin.auth.get_user(access_token)
        except Exception as error:
            raise ValueError("Invalid or expired Supabase session") from error
        user = getattr(response, "user", None)
        if user is None:
            raise ValueError("Invalid or expired Supabase session")
        user_id = str(user.id)
        resolved_project_id = project_id or await self.get_project_id()
        response = (
            await admin.table("project_members")
            .select("id,project_id,user_id,role,status,revoked_at")
            .eq("project_id", resolved_project_id)
            .eq("user_id", user_id)
            .limit(1)
            .execute()
        )
        row = (response.data or [None])[0]
        return {
            "user_id": user_id,
            "email": (getattr(user, "email", None) or "").lower(),
            "project_id": resolved_project_id,
            "membership": row,
        }

    async def verify_admin_membership(self, access_token: str) -> dict[str, Any]:
        """Return the role and status used by the administrator gate."""
        result = await self.read_membership(access_token)
        row = result.get("membership") or {}
        return {
            "user_id": result["user_id"],
            "email": result["email"],
            "project_id": result["project_id"],
            "role": row.get("role"),
            "status": row.get("status"),
        }

    # --------------------------------------------------------------- subjects
    @staticmethod
    def _subject_email(subject: str) -> str:
        key = subject.strip().lower()
        if key == "alice":
            return config.TARGET_EMAIL
        if key == "bob":
            return config.CONTROL_EMAIL
        raise ValueError("Subject must be alice or bob")

    async def list_subjects(self) -> dict[str, Any]:
        admin = await self._get_admin()
        project_id = await self.get_project_id()
        users = await admin.auth.admin.list_users()
        wanted = {
            config.TARGET_EMAIL.lower(): "alice",
            config.CONTROL_EMAIL.lower(): "bob",
        }
        identities: dict[str, dict[str, str]] = {}
        for user in users:
            email = (getattr(user, "email", None) or "").lower()
            key = wanted.get(email)
            if key:
                identities[key] = {
                    "id": key,
                    "email": email,
                    "user_id": str(user.id),
                    "label": "Alice" if key == "alice" else "Bob",
                    "role": "Target User" if key == "alice" else "Control User",
                }

        rows: dict[str, dict[str, Any]] = {}
        user_ids = [item["user_id"] for item in identities.values()]
        if user_ids:
            response = (
                await admin.table("project_members")
                .select("user_id,status,revoked_at")
                .eq("project_id", project_id)
                .in_("user_id", user_ids)
                .execute()
            )
            rows = {str(row.get("user_id")): row for row in (response.data or [])}

        subjects = []
        for key in ("alice", "bob"):
            if key not in identities:
                continue
            identity = identities[key]
            row = rows.get(identity["user_id"], {})
            subjects.append(
                {
                    **identity,
                    "project_id": project_id,
                    "status": row.get("status") or "active",
                    "revoked_at": row.get("revoked_at"),
                }
            )
        return {"project_id": project_id, "subjects": subjects}

    async def set_subject_status(self, subject: str, status: str) -> dict[str, Any]:
        if status not in ("active", "revoked"):
            raise ValueError("Status must be active or revoked")
        email = self._subject_email(subject).lower()
        project_id = await self.get_project_id()
        admin = await self._get_admin()
        users = await admin.auth.admin.list_users()
        user = next(
            (
                item
                for item in users
                if (getattr(item, "email", None) or "").lower() == email
            ),
            None,
        )
        if user is None:
            raise ValueError(f"No Supabase user found for {email}")
        user_id = str(user.id)
        if status == "revoked":
            result = await self.revoke_membership(project_id, user_id)
            if not result.get("updated_rows"):
                raise RuntimeError("No membership row was updated")
            revoked_at = result.get("revoked_at")
        else:
            await self.restore_state(project_id, [user_id])
            revoked_at = None
        key = subject.lower()
        return {
            "id": key,
            "email": email,
            "user_id": user_id,
            "project_id": project_id,
            "label": "Alice" if key == "alice" else "Bob",
            "role": "Target User" if key == "alice" else "Control User",
            "status": status,
            "revoked_at": revoked_at,
        }

    async def get_user_by_email(self, email: str) -> dict[str, Any] | None:
        admin = await self._get_admin()
        wanted = email.strip().lower()
        users = await admin.auth.admin.list_users()
        for item in users:
            if (getattr(item, "email", None) or "").lower() == wanted:
                return {"user_id": str(item.id), "email": wanted}
        return None

    async def insert_security_alert(self, row: dict[str, Any]) -> dict[str, Any]:
        """Insert a security alert into Supabase security_alerts using service role."""
        admin = await self._get_admin()
        response = await admin.table("security_alerts").insert(row).execute()
        rows = response.data or []
        return rows[0] if rows else row

    async def list_security_alerts(self, limit: int = 20) -> list[dict[str, Any]]:
        """Fetch latest security alerts ordered by created_at descending."""
        admin = await self._get_admin()
        response = (
            await admin.table("security_alerts")
            .select("*")
            .order("created_at", desc=True)
            .limit(limit)
            .execute()
        )
        return list(response.data or [])

    async def set_member_status(
        self, user_email: str, status: str
    ) -> dict[str, Any]:
        """Service-role revoke or restore for any seeded user email."""
        if status not in ("active", "revoked"):
            raise ValueError("Status must be active or revoked")
        found = await self.get_user_by_email(user_email)
        if found is None:
            raise ValueError(f"No Supabase user found for {user_email}")
        project_id = await self.get_project_id()
        user_id = found["user_id"]
        if status == "revoked":
            result = await self.revoke_membership(project_id, user_id)
            if not result.get("updated_rows"):
                raise RuntimeError("No membership row was updated")
            revoked_at = result.get("revoked_at")
        else:
            await self.restore_state(project_id, [user_id])
            revoked_at = None
        return {
            "user_email": found["email"],
            "email": found["email"],
            "user_id": user_id,
            "project_id": project_id,
            "status": status,
            "revoked_at": revoked_at,
        }

    # ------------------------------------------------------------- messages
    async def insert_project_message(
        self,
        content: str,
        message_code: str = "ADMIN_DIRECTIVE",
        sender_email: str | None = None,
    ) -> dict[str, Any]:
        admin = await self._get_admin()
        project_id = await self.get_project_id()
        payload: dict[str, Any] = {
            "project_id": project_id,
            "message_code": message_code,
            "content": content,
        }
        if sender_email:
            found = await self.get_user_by_email(sender_email)
            if found:
                payload["sender_id"] = found["user_id"]
        response = await admin.table("project_messages").insert(payload).execute()
        return (response.data or [None])[0] or {}

    async def list_project_messages(self, limit: int = 80) -> list[dict[str, Any]]:
        admin = await self._get_admin()
        project_id = await self.get_project_id()
        response = (
            await admin.table("project_messages")
            .select("*")
            .eq("project_id", project_id)
            .order("created_at", desc=True)
            .limit(max(1, min(200, limit)))
            .execute()
        )
        return list(response.data or [])

    async def broadcast_control(self, event: str, payload: dict[str, Any]) -> bool:
        """Best-effort Realtime broadcast on the shared project-control topic."""
        try:
            admin = await self._get_admin()
            channel = admin.channel("project-control")
            await channel.subscribe()
            await asyncio.sleep(0.15)
            await channel.send_broadcast(event, payload)
            await asyncio.sleep(0.15)
            await admin.remove_channel(channel)
            return True
        except Exception as error:  # noqa: BLE001 - broadcast is best effort
            logger.warning("Realtime broadcast failed: %s", error)
            return False

    # ---------------------------------------------------------------- restore
    async def restore_state(
        self, project_id: str, user_ids: list[str]
    ) -> dict[str, Any]:
        admin = await self._get_admin()
        clean_ids = [uid for uid in user_ids if uid]
        restored = 0
        if clean_ids:
            response = (
                await admin.table("project_members")
                .update({"status": "active", "revoked_at": None})
                .eq("project_id", project_id)
                .in_("user_id", clean_ids)
                .execute()
            )
            restored = len(response.data or [])
        unbanned: list[str] = []
        for user_id in clean_ids:
            try:
                await admin.auth.admin.update_user_by_id(
                    user_id, {"ban_duration": "none"}
                )
                unbanned.append(user_id)
            except Exception as error:
                logger.warning("Could not unban %s: %s", user_id, error)
        return {"members_restored": restored, "unbanned": unbanned}

    async def startup_recovery(self) -> dict[str, Any]:
        """Unban the seeded test users and re-activate their memberships."""
        admin = await self._get_admin()
        users = await admin.auth.admin.list_users()
        wanted = {config.TARGET_EMAIL.lower(), config.CONTROL_EMAIL.lower()}
        user_ids = [
            str(user.id)
            for user in users
            if (getattr(user, "email", None) or "").lower() in wanted
        ]
        project_id = await self.get_project_id()
        result = await self.restore_state(project_id, user_ids)
        result.update({"project_id": project_id, "user_ids": user_ids})
        return result
