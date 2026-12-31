#!/usr/bin/env python3
"""Start Processing; dev mode proves the socket is local before importing it."""

from __future__ import annotations

import socket
import sys
from pathlib import Path

from dotenv import load_dotenv
import uvicorn

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src"
sys.path.insert(0, str(SRC))


def main() -> None:
    # The dedicated launcher supplies ephemeral dev settings. A checked-out
    # .env must never replace those inherited values.
    load_dotenv(ROOT / ".env", override=False)
    from api.auth import authentication_mode

    if authentication_mode() == "entra":
        uvicorn.run("api.server:app", host="127.0.0.1", port=8000, reload=True, app_dir=str(SRC))
        return

    from api.dev_auth import local_secret, register_local_listener

    local_secret()  # Validate before binding; never generate or print secrets.
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        listener.bind(("127.0.0.1", 8000))
        listener.listen(128)
        register_local_listener(listener)
        from api import server

        config = uvicorn.Config(server.app, host="127.0.0.1", port=8000, proxy_headers=False)
        uvicorn.Server(config).run(sockets=[listener])


if __name__ == "__main__":
    main()
