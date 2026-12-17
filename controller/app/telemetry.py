"""WebSocket fan-out hub for the Backend X-Ray telemetry stream."""

from __future__ import annotations

import asyncio
import logging
from collections import deque
from typing import Any

from fastapi import WebSocket

logger = logging.getLogger("revokelab.telemetry")

HISTORY_SIZE = 300


class TelemetryHub:
    """Broadcast structured JSON frames to every connected monitor."""

    def __init__(self) -> None:
        self._clients: set[WebSocket] = set()
        self._history: deque[dict[str, Any]] = deque(maxlen=HISTORY_SIZE)
        self._lock = asyncio.Lock()

    @property
    def client_count(self) -> int:
        return len(self._clients)

    def snapshot(self) -> list[dict[str, Any]]:
        return list(self._history)

    async def connect(self, websocket: WebSocket) -> None:
        await websocket.accept()
        async with self._lock:
            self._clients.add(websocket)
            history = list(self._history)
        for frame in history:
            try:
                await websocket.send_json(frame)
            except Exception:  # pragma: no cover - client vanished
                break
        logger.info("Telemetry client connected (%d total)", len(self._clients))

    async def disconnect(self, websocket: WebSocket) -> None:
        async with self._lock:
            self._clients.discard(websocket)
        logger.info("Telemetry client disconnected (%d left)", len(self._clients))

    async def broadcast(self, frame: dict[str, Any]) -> None:
        async with self._lock:
            self._history.append(frame)
            clients = list(self._clients)
        if not clients:
            return
        dead: list[WebSocket] = []
        for websocket in clients:
            try:
                await websocket.send_json(frame)
            except Exception:
                dead.append(websocket)
        if dead:
            async with self._lock:
                for websocket in dead:
                    self._clients.discard(websocket)


hub = TelemetryHub()
