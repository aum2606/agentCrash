"""Browser-test stack: a throwaway PostgreSQL database, the real API and the real worker.

Run as ``uv run python tests/e2e/stack.py [port]``. It prints one JSON line
``{"url": ..., "token": ...}`` once the API answers, then waits until its stdin closes (the
Playwright global teardown does that) and removes everything it created. Mock mode only: no model
provider or credential is involved. The token is a throwaway for this database and is only ever
written to the temporary directory and that one line.
"""

import json
import os
import secrets
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

from sqlalchemy import create_engine, text

from agentcrash.settings import load_settings

ROOT = Path(__file__).resolve().parents[2]


def _stop(proc: subprocess.Popen[bytes]) -> None:
    if proc.poll() is not None:
        return
    if sys.platform == "win32":  # the venv launcher spawns the real interpreter as a child
        subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], capture_output=True)
    else:
        proc.terminate()
    try:
        proc.wait(timeout=15)
    except subprocess.TimeoutExpired:
        proc.kill()


def main() -> int:
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8799
    settings = load_settings(ROOT)
    name = f"agentcrash_e2e_{secrets.token_hex(6)}"
    admin = create_engine(settings.database_url, isolation_level="AUTOCOMMIT")
    with admin.connect() as conn:
        conn.execute(text(f'CREATE DATABASE "{name}"'))
    work = Path(tempfile.mkdtemp(prefix="agentcrash-e2e-"))
    children: list[subprocess.Popen[bytes]] = []
    try:
        env = {
            **os.environ,
            "AGENTCRASH_ROOT": str(ROOT),
            "AGENTCRASH_TOKEN_FILE": str(work / "token"),
            "AGENTCRASH_DATABASE_URL": settings.database_url.set(database=name).render_as_string(
                hide_password=False
            ),
        }
        exe = shutil.which("agentcrash")
        alembic = shutil.which("alembic")
        if not exe or not alembic:
            print("run through `uv run` so agentcrash and alembic are on PATH", file=sys.stderr)
            return 2
        for cmd in ([alembic, "upgrade", "head"], [exe, "dev", "init"]):
            subprocess.run(cmd, cwd=ROOT, env=env, check=True, capture_output=True)
        children.append(subprocess.Popen([exe, "api", "--port", str(port)], cwd=ROOT, env=env))
        children.append(subprocess.Popen([exe, "worker"], cwd=ROOT, env=env))
        url = f"http://127.0.0.1:{port}"
        deadline = time.monotonic() + 60
        while True:
            try:
                urllib.request.urlopen(f"{url}/health/live", timeout=2).close()
                break
            except OSError:
                if time.monotonic() > deadline or any(c.poll() is not None for c in children):
                    print("the API did not start", file=sys.stderr)
                    return 1
                time.sleep(0.5)
        token = (work / "token").read_text(encoding="utf-8").strip()
        print(json.dumps({"url": url, "token": token}), flush=True)
        sys.stdin.read()  # blocks until the parent closes stdin (or dies)
        return 0
    finally:
        for child in reversed(children):
            _stop(child)
        shutil.rmtree(work, ignore_errors=True)
        with admin.connect() as conn:  # only ever the database created above
            conn.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        admin.dispose()


if __name__ == "__main__":
    raise SystemExit(main())
