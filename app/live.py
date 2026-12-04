"""Opt-in local OBS relay. Credentials stay in memory and never enter logs or SQLite.

The separate worker is loopback-only and runs just for the life of a session.
It forwards packets without encoding. It does not confirm public visibility.
"""
from __future__ import annotations

import asyncio
import ipaddress
import json
import os
import shutil
import socket
from urllib.parse import urlsplit

from . import config

MAX_DESTINATIONS = 3
_LOCK = asyncio.Lock()
_process: asyncio.subprocess.Process | None = None


class LiveError(Exception):
    pass


def enabled() -> bool:
    return os.environ.get("LIVE_ENABLED", "0") == "1"


def _port() -> int:
    try:
        port = int(os.environ.get("LIVE_RTMP_PORT", "1935"))
        if not 1024 <= port <= 65535:
            raise ValueError
        return port
    except ValueError as exc:
        raise LiveError("live_port_invalid") from exc


async def _destination(item: dict) -> dict:
    name = str(item.get("name") or "").strip()
    server = str(item.get("server") or "").strip()
    key = str(item.get("key") or "").strip()
    if not name or len(name) > 60 or not key or len(key) > 2000 or len(server) > 2000:
        raise LiveError("live_destination_invalid")
    if any(ord(c) < 33 or ord(c) == 127 for c in server + key):
        raise LiveError("live_destination_invalid")
    try:
        parsed = urlsplit(server)
        port = parsed.port or (443 if parsed.scheme == "rtmps" else 1935)
        if (parsed.scheme not in {"rtmp", "rtmps"} or not parsed.hostname or parsed.username
                or parsed.password or parsed.query or parsed.fragment or not 1 <= port <= 65535):
            raise ValueError
        addresses = await asyncio.wait_for(asyncio.get_running_loop().getaddrinfo(
            parsed.hostname, port, type=socket.SOCK_STREAM), timeout=5)
        if not addresses or any(not ipaddress.ip_address(addr[4][0].split('%')[0]).is_global for addr in addresses):
            raise ValueError
    except (ValueError, OSError, asyncio.TimeoutError) as exc:
        raise LiveError("live_destination_invalid") from exc
    return {"name": name, "url": server.rstrip('/') + '/' + key}


async def _command(proc: asyncio.subprocess.Process, data: dict) -> dict:
    if proc.returncode is not None or proc.stdin is None or proc.stdout is None:
        raise LiveError("live_worker_unavailable")
    try:
        proc.stdin.write((json.dumps(data, ensure_ascii=False) + "\n").encode())
        await proc.stdin.drain()
        line = await asyncio.wait_for(proc.stdout.readline(), timeout=8)
        result = json.loads(line)
        if not isinstance(result, dict) or not result.get("ok"):
            raise LiveError("live_worker_unavailable")
        return result
    except (BrokenPipeError, ConnectionError, ValueError, asyncio.TimeoutError) as exc:
        raise LiveError("live_worker_unavailable") from exc


async def start(destinations: list[dict]) -> dict:
    global _process
    async with _LOCK:
        if not enabled():
            raise LiveError("live_disabled")
        if _process and _process.returncode is None:
            raise LiveError("live_already_running")
        if not 1 <= len(destinations) <= MAX_DESTINATIONS:
            raise LiveError("live_destination_count")
        node = shutil.which("node")
        ffmpeg = shutil.which("ffmpeg")
        worker = config.BASE_DIR / "live" / "relay.cjs"
        dependency = config.BASE_DIR / "live" / "node_modules" / "node-media-server"
        if not node or not ffmpeg or not worker.is_file() or not dependency.is_dir():
            raise LiveError("live_dependencies_missing")
        port = _port()
        normalized = [await _destination(item) for item in destinations]
        try:
            proc = await asyncio.create_subprocess_exec(
                node, str(worker), stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.DEVNULL, cwd=str(worker.parent))
        except OSError as exc:
            raise LiveError("live_worker_unavailable") from exc
        _process = proc
        try:
            result = await _command(proc, {"type":"start", "port":port, "ffmpeg":ffmpeg, "destinations":normalized})
            return {"ok": True, "server": f"rtmp://127.0.0.1:{result['port']}/live", "key": result["key"]}
        except BaseException:
            await _stop_unlocked()
            raise


async def status() -> dict:
    async with _LOCK:
        if not enabled():
            return {"enabled":False, "running":False}
        if not _process or _process.returncode is not None:
            return {"enabled":True, "running":False}
        try:
            return {"enabled":True, **(await _command(_process, {"type":"status"}))}
        except LiveError:
            await _stop_unlocked()
            return {"enabled":True, "running":False, "error":"live_worker_unavailable"}


async def _stop_unlocked() -> None:
    global _process
    proc, _process = _process, None
    if not proc:
        return
    if proc.returncode is None:
        try:
            await _command(proc, {"type":"stop"})
        except LiveError:
            pass
        try:
            await asyncio.wait_for(proc.wait(), timeout=3)
        except asyncio.TimeoutError:
            proc.kill()
            await proc.wait()


async def stop() -> None:
    async with _LOCK:
        await _stop_unlocked()
