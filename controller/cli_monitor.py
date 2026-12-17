"""Terminal 1: Live Rich Backend X-Ray and experiment console."""

from __future__ import annotations

import asyncio
import json
import time
from collections import deque
from typing import Any

import httpx
import websockets
from rich.console import Console, Group
from rich.layout import Layout
from rich.live import Live
from rich.panel import Panel
from rich.progress_bar import ProgressBar
from rich.prompt import Prompt
from rich.table import Table
from rich.text import Text

API_BASE = "http://127.0.0.1:8000"
WS_URL = "ws://127.0.0.1:8000/ws/admin/telemetry"

console = Console()

MENU = Panel(
    Group(
        Text("RevokeLab Experiment Console", style="bold cyan"),
        Text("[1] Run Standard Revocation          (strict_rls -> expect PASS)"),
        Text("[2] Toggle vulnerable_public_stream & run leak demo (expect FAIL)"),
        Text("[3] Run 401 vs 403 Zombie-Token Detector"),
        Text("[4] Run Blast-Radius Stress Benchmark (5 concurrent sockets)"),
        Text("[5] Reset cloud security mode to strict_rls"),
        Text("[r] Refresh cloud health    [q] Quit"),
    ),
    title="Menu",
    border_style="cyan",
)

VERDICT_COLORS = {"PASS": "green", "FAIL": "red", "INCONCLUSIVE": "yellow"}
STATE_COLORS = {
    "state_transition": "cyan",
    "packet_log": "white",
    "user_notification": "magenta",
    "admin_notification": "yellow",
    "verdict_ready": "green",
    "cutoff_progress": "blue",
}


class DashboardState:
    def __init__(self) -> None:
        self.experiment_id: int | None = None
        self.running = False
        self.status = "idle"
        self.phase = "IDLE"
        self.progress = 0
        self.progress_label = ""
        self.packets: deque[dict[str, Any]] = deque(maxlen=14)
        self.events: deque[dict[str, Any]] = deque(maxlen=10)
        self.notifications: deque[dict[str, Any]] = deque(maxlen=6)
        self.verdict: str | None = None
        self.verdict_payload: dict[str, Any] = {}
        self.cloud: dict[str, Any] = {}

    def reset_for_run(self, experiment_id: int) -> None:
        self.experiment_id = experiment_id
        self.running = True
        self.status = "queued"
        self.phase = "QUEUED"
        self.progress = 0
        self.progress_label = "Waiting for the controller"
        self.packets.clear()
        self.events.clear()
        self.notifications.clear()
        self.verdict = None
        self.verdict_payload = {}

    def apply(self, frame: dict[str, Any]) -> None:
        experiment_id = frame.get("experiment_id")
        if (
            self.running
            and self.experiment_id is not None
            and experiment_id is not None
            and experiment_id != self.experiment_id
        ):
            return
        event_type = frame.get("event_type")
        self.phase = frame.get("state") or self.phase
        if event_type == "state_transition":
            self.phase = frame.get("state") or self.phase
            self.events.appendleft(
                {
                    "time": _short_time(frame.get("timestamp")),
                    "state": self.phase,
                    "message": frame.get("message") or "",
                }
            )
        elif event_type == "packet_log":
            packet = frame.get("packet")
            if packet:
                self.packets.appendleft(packet)
        elif event_type == "cutoff_progress":
            data = frame.get("data") or {}
            self.progress = int(data.get("percent") or 0)
            self.progress_label = data.get("label") or self.progress_label
        elif event_type in ("user_notification", "admin_notification"):
            notice = frame.get("data") or {}
            if notice:
                self.notifications.appendleft(notice)
        elif event_type == "verdict_ready":
            data = frame.get("data") or {}
            self.verdict = data.get("verdict")
            self.verdict_payload = data
            self.running = False
            self.progress = 100

    def apply_detail(self, payload: dict[str, Any]) -> None:
        experiment = payload.get("experiment") or {}
        self.status = experiment.get("status") or self.status
        self.verdict = experiment.get("verdict") or self.verdict
        if experiment.get("status") in ("completed", "failed"):
            self.running = False
            if not self.verdict_payload:
                self.verdict_payload = experiment.get("report") or {}


def _short_time(value: Any) -> str:
    if not isinstance(value, str):
        return ""
    text = value.split("T")[-1]
    return text[:12]


def _status_style(status_code: Any) -> str:
    try:
        code = int(status_code)
    except (TypeError, ValueError):
        return "white"
    if code < 300:
        return "green"
    if code in (401, 403):
        return "yellow"
    if code >= 500:
        return "red"
    return "bright_red"


def _packet_table(state: DashboardState) -> Table:
    table = Table(
        expand=True,
        show_header=True,
        header_style="bold",
        box=None,
        pad_edge=False,
    )
    table.add_column("DIR", width=9)
    table.add_column("CH", width=8)
    table.add_column("CODE", width=5, justify="right")
    table.add_column("ms", width=7, justify="right")
    table.add_column("CALL", ratio=1)
    for packet in list(state.packets):
        direction = packet.get("direction", "")
        channel = packet.get("channel", "")
        code = packet.get("status_code")
        latency = packet.get("latency_ms")
        style = "green" if direction == "OUTBOUND" else "cyan"
        table.add_row(
            Text(direction, style=style),
            Text(str(channel), style="bright_black"),
            Text(str(code) if code is not None else "-", style=_status_style(code)),
            Text(f"{latency:.1f}" if isinstance(latency, (int, float)) else "-"),
            Text(str(packet.get("summary") or ""), overflow="ellipsis"),
        )
    return table


def _events_panel(state: DashboardState) -> Panel:
    lines = []
    for event in list(state.events)[:9]:
        lines.append(
            Text.assemble(
                (f"{event['time']:<13}", "bright_black"),
                (f"{event['state']:<26}", "cyan"),
                (event["message"], "white"),
            )
        )
    if not lines:
        lines = [Text("Waiting for telemetry...", style="bright_black")]
    return Panel(Group(*lines), title="State transitions", border_style="blue")


def _notification_panel(state: DashboardState) -> Panel:
    lines = []
    for notice in list(state.notifications)[:5]:
        severity = notice.get("severity", "info")
        color = {"critical": "red", "warning": "yellow", "success": "green"}.get(
            severity, "magenta"
        )
        lines.append(Text(str(notice.get("text") or ""), style=color))
    if not lines:
        lines = [Text("No alerts yet.", style="bright_black")]
    return Panel(Group(*lines), title="Alerts", border_style="magenta")


def render(state: DashboardState) -> Layout:
    cloud = state.cloud or {}
    mode = cloud.get("enforcement_mode") or "unknown"
    connected = cloud.get("connected")
    health = Text.assemble(
        ("REVOKELAB X-RAY  ", "bold cyan"),
        ("cloud: ", "bright_black"),
        ("online" if connected else "offline", "green" if connected else "red"),
        ("   mode: ", "bright_black"),
        (str(mode), "magenta"),
        ("   latency: ", "bright_black"),
        (
            f"{cloud.get('latency_ms', 0):.0f} ms"
            if isinstance(cloud.get("latency_ms"), (int, float))
            else "n/a",
            "white",
        ),
        ("   run: ", "bright_black"),
        (
            f"#{state.experiment_id}" if state.experiment_id else "-",
            "yellow",
        ),
        ("   phase: ", "bright_black"),
        (state.phase, "cyan"),
    )
    if state.verdict:
        health = Text.assemble(
            health,
            ("   verdict: ", "bright_black"),
            (str(state.verdict), VERDICT_COLORS.get(str(state.verdict), "white")),
        )

    layout = Layout()
    layout.split_column(
        Layout(Panel(health, border_style="cyan"), name="header", size=3),
        Layout(name="body"),
        Layout(name="footer", size=8),
    )
    layout["body"].split_row(
        Layout(
            Panel(_packet_table(state), title="Packet log", border_style="green"),
            name="packets",
            ratio=3,
        ),
        Layout(name="side", ratio=2),
    )
    layout["side"].split_column(
        Layout(_events_panel(state), name="events"),
        Layout(
            Panel(
                Group(
                    Text(state.progress_label or "Idle", style="bold"),
                    ProgressBar(
                        total=100,
                        completed=state.progress,
                        width=None,
                    ),
                ),
                title="Exposure race",
                border_style="yellow",
            ),
            name="progress",
            size=4,
        ),
    )
    layout["footer"].update(_notification_panel(state))
    return layout


async def ws_listener(state: DashboardState) -> None:
    while True:
        try:
            async with websockets.connect(WS_URL, ping_interval=20) as socket:
                async for raw in socket:
                    try:
                        state.apply(json.loads(raw))
                    except json.JSONDecodeError:
                        continue
        except Exception:
            await asyncio.sleep(1.5)


def _admin_notification_text(report: dict[str, Any]) -> str:
    for notice in report.get("notifications") or []:
        if notice.get("type") == "admin_notification":
            return str(notice.get("text") or "")
    return ""


def _user_notification_text(report: dict[str, Any]) -> str:
    for notice in report.get("notifications") or []:
        if notice.get("type") == "user_notification":
            return str(notice.get("text") or "")
    return ""


async def refresh_cloud(client: httpx.AsyncClient, state: DashboardState) -> None:
    try:
        response = await client.get("/api/health", timeout=20)
        response.raise_for_status()
        state.cloud = response.json().get("cloud") or {}
    except Exception as error:
        state.cloud = {
            "connected": False,
            "enforcement_mode": None,
            "latency_ms": None,
            "error": str(error),
        }


async def print_summary(client: httpx.AsyncClient, experiment_id: int) -> None:
    try:
        response = await client.get(f"/api/experiments/{experiment_id}", timeout=30)
        response.raise_for_status()
        payload = response.json()
    except Exception as error:
        console.print(Panel(f"Could not load the report: {error}", border_style="red"))
        return

    experiment = payload.get("experiment") or {}
    report = payload.get("report") or {}
    verdict = str(experiment.get("verdict") or "UNKNOWN")
    color = VERDICT_COLORS.get(verdict, "white")

    console.print()
    console.print(
        Panel(
            Group(
                Text(f"VERDICT: {verdict}", style=f"bold {color}"),
                Text(str(report.get("reason") or experiment.get("error") or "")),
            ),
            border_style=color,
            title=f"Experiment #{experiment_id}",
        )
    )

    admin_text = _admin_notification_text(report)
    if admin_text:
        console.print(Panel(admin_text, title="Administrator alert", border_style=color))
    user_text = _user_notification_text(report)
    if user_text:
        console.print(
            Panel(user_text, title="Target user notice", border_style="magenta")
        )

    breakdown = payload.get("latency_breakdown") or {}
    if breakdown:
        table = Table(title="Latency breakdown", box=None, show_header=True)
        table.add_column("network_ms", justify="right")
        table.add_column("db_commit_ms", justify="right")
        table.add_column("enforcement_ms", justify="right")
        table.add_column("total_delta_ms", justify="right")
        table.add_row(
            str(breakdown.get("network_ms")),
            str(breakdown.get("db_commit_ms")),
            str(breakdown.get("enforcement_ms")),
            str(breakdown.get("total_delta_ms")),
        )
        console.print(table)

    stress = report.get("stress")
    if stress:
        console.print(
            Panel(
                Text(
                    "sessions={sessions}  p50={p50} ms  p95={p95} ms  "
                    "max={max} ms  leaked={leaked}".format(
                        sessions=stress.get("sessions"),
                        p50=stress.get("p50_ms"),
                        p95=stress.get("p95_ms"),
                        max=stress.get("max_ms"),
                        leaked=stress.get("leaked_sessions_count"),
                    )
                ),
                title="Blast radius",
                border_style="yellow",
            )
        )

    zombie = report.get("zombie")
    if zombie:
        console.print(
            Panel(
                Text(
                    "membership revoke -> {a}   global ban -> {b}   "
                    "ghosted JWT={g}   realtime after ban={r}".format(
                        a=zombie.get("membership_probe_code"),
                        b=zombie.get("post_ban_probe_code"),
                        g=zombie.get("token_ghosted"),
                        r=zombie.get("realtime_after_ban_messages"),
                    )
                ),
                title="Zombie token",
                border_style="yellow",
            )
        )

    console.print(
        Text(
            f"Certificate: {API_BASE}/api/experiments/{experiment_id}/certificate",
            style="bright_black",
        )
    )


async def run_experiment(
    client: httpx.AsyncClient,
    state: DashboardState,
    *,
    mode: str,
    cutoff_seconds: float = 1.5,
    concurrency: int = 5,
    security_mode: str | None = None,
) -> None:
    body: dict[str, Any] = {
        "mode": mode,
        "cutoff_seconds": cutoff_seconds,
        "concurrency": concurrency,
    }
    if security_mode:
        body["security_mode"] = security_mode
    try:
        response = await client.post("/api/experiments/run", json=body, timeout=60)
        response.raise_for_status()
        experiment_id = response.json()["experiment_id"]
    except Exception as error:
        console.print(
            Panel(
                f"Could not start the experiment: {error}\n"
                "Start the API first: uvicorn app.main:app --reload --port 8000",
                border_style="red",
            )
        )
        return

    state.reset_for_run(experiment_id)
    console.print(f"Experiment #{experiment_id} running...")
    await refresh_cloud(client, state)

    deadline = time.time() + 240
    with Live(
        render(state),
        console=console,
        refresh_per_second=10,
        screen=False,
    ) as live:
        while time.time() < deadline:
            await asyncio.sleep(0.15)
            try:
                response = await client.get(
                    f"/api/experiments/{experiment_id}", timeout=20
                )
                response.raise_for_status()
                state.apply_detail(response.json())
            except Exception:
                pass
            live.update(render(state))
            if state.status in ("completed", "failed"):
                await asyncio.sleep(0.3)
                live.update(render(state))
                break

    await print_summary(client, experiment_id)
    await refresh_cloud(client, state)


async def set_mode(client: httpx.AsyncClient, mode: str) -> bool:
    try:
        response = await client.post(
            "/api/cloud/security-mode", json={"mode": mode}, timeout=30
        )
        response.raise_for_status()
        console.print(
            f"Cloud enforcement mode set to [magenta]{mode}[/magenta] "
            f"({response.json().get('latency_ms')} ms)"
        )
        return True
    except Exception as error:
        console.print(f"[red]Could not set the mode:[/red] {error}")
        return False


async def menu_loop() -> None:
    state = DashboardState()
    listener = asyncio.create_task(ws_listener(state))
    async with httpx.AsyncClient(base_url=API_BASE) as client:
        await refresh_cloud(client, state)
        if not state.cloud.get("connected"):
            console.print(
                Panel(
                    "The controller cannot reach Supabase yet. Check .env and "
                    "start the API server first.",
                    border_style="yellow",
                    title="Cloud warning",
                )
            )
        while True:
            console.print(MENU)
            choice = await asyncio.to_thread(
                Prompt.ask,
                "[bold cyan]Select[/bold cyan]",
                choices=["0", "1", "2", "3", "4", "5", "r", "q"],
                default="q",
                show_choices=False,
            )
            if choice in ("q", "0"):
                break
            if choice == "r":
                await refresh_cloud(client, state)
                console.print_json(json.dumps(state.cloud))
                continue
            if choice == "5":
                await set_mode(client, "strict_rls")
                await refresh_cloud(client, state)
                continue
            if choice == "1":
                await set_mode(client, "strict_rls")
                await run_experiment(client, state, mode="standard")
            elif choice == "2":
                if await set_mode(client, "vulnerable_public_stream"):
                    await run_experiment(
                        client,
                        state,
                        mode="standard",
                        security_mode="vulnerable_public_stream",
                    )
            elif choice == "3":
                await set_mode(client, "strict_rls")
                await run_experiment(client, state, mode="zombie_token")
            elif choice == "4":
                await set_mode(client, "strict_rls")
                await run_experiment(
                    client, state, mode="blast_radius", concurrency=5
                )
            await refresh_cloud(client, state)

    listener.cancel()
    try:
        await listener
    except asyncio.CancelledError:
        pass


def main() -> None:
    console.print(
        Panel(
            Group(
                Text("RevokeLab Terminal 1", style="bold cyan"),
                Text("Live Backend X-Ray + experiment console"),
                Text(f"API: {API_BASE}", style="bright_black"),
            ),
            border_style="cyan",
        )
    )
    try:
        asyncio.run(menu_loop())
    except KeyboardInterrupt:
        console.print("\n[dim]Console closed.[/dim]")


if __name__ == "__main__":
    main()
