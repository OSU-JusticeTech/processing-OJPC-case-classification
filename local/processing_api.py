"""Run the Processing API without Microsoft sign-in, on this computer only.

Only the check of Microsoft's signature is replaced. The rest of the API,
including its database and Clerk searches, is the app's own code.
"""

import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC = HERE.parent / "processing" / "src"
sys.path.insert(0, str(SRC))

# Versions of the app from before Microsoft sign-in have nothing to replace.
if (SRC / "api" / "auth.py").exists():
    from api import auth

    LOCAL_USER = {
        "tid": os.environ["AUTH_OSU_TENANT_ID"],
        "oid": "99999999-9999-4999-8999-999999999999",
        "name": "Local tester",
        "email": "local-tester@example.invalid",
        "roles": [os.environ["OJPC_LOCAL_ROLE"]],
    }
    auth.EntraTokenValidator.authenticate = lambda self, token: dict(LOCAL_USER)

from api.server import app  # noqa: E402,F401

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "processing_api:app",
        host="127.0.0.1",
        port=8000,
        app_dir=str(HERE),
        # On Windows the reloader does not always stop with the app.
        reload=os.name != "nt",
        reload_dirs=[str(SRC)],
    )
