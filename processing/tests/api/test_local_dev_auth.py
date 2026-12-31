"""Exercise local mode with a real registered loopback socket, never an auth bypass.

TestClient supplies synthetic HTTP peers; the startup proof still uses an actual
bound/listening socket, just as scripts/run_processing_api.py does in production.
No Microsoft or live court network requests are made by these tests.
"""

from __future__ import annotations

import hashlib
import hmac
import importlib.util
import io
import os
import socket
import struct
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from starlette.requests import Request

# The processing/ service root.
ROOT = Path(__file__).resolve().parents[2]

from api import auth as api_auth
from api import dev_auth, dev_data

KEY = "ab" * 32
HEADERS = {"Origin": "http://localhost:5173", "X-OJPC-Local-Dev": KEY}


@pytest.fixture
def local_app(monkeypatch, tmp_path):
    monkeypatch.setenv("AUTH_MODE", "dev")
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("OJPC_LOCAL_DEV_KEY", KEY)
    sentinel = tmp_path / "real-clients.sqlite"
    sentinel.write_bytes(b"PRODUCTION DATABASE MUST NOT BE OPENED")
    monkeypatch.setenv("OJPC_DB_PATH", str(sentinel))
    monkeypatch.setattr(dev_auth, "_listener", None)
    clock = [1_800_000_000.0]
    monkeypatch.setattr(dev_auth, "sessions", dev_auth.DevSessionStore(lambda: clock[0]))
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        listener.bind(("127.0.0.1", 8000))
        listener.listen(1)
        dev_auth.register_local_listener(listener)
        spec = importlib.util.spec_from_file_location("local_dev_api_server", ROOT / "src" / "api" / "server.py")
        module = importlib.util.module_from_spec(spec)
        monkeypatch.setitem(sys.modules, "local_dev_api_server", module)
        spec.loader.exec_module(module)

        def no_network(*args, **kwargs):
            pytest.fail("A local workflow attempted live court access")

        monkeypatch.setattr(module, "search_and_store_case", no_network)
        monkeypatch.setattr(module, "fetch_case_documents", no_network)
        monkeypatch.setattr(module, "fetch_case_history", no_network)
        monkeypatch.setattr(module, "search_by_name", no_network)
        monkeypatch.setattr(module, "attach_named_cases", no_network)
        monkeypatch.setattr(module, "fetch_document_bytes", no_network)
        # Guard also against indirect scraper calls inside resolve_case_for_ui.
        monkeypatch.setattr("requests.sessions.Session.request", no_network)
        yield module, clock, sentinel, listener
    assert sentinel.read_bytes() == b"PRODUCTION DATABASE MUST NOT BE OPENED"
    assert set(tmp_path.iterdir()) == {sentinel}


@pytest.fixture
def local_client(local_app):
    module, clock, sentinel, listener = local_app
    with TestClient(
        module.app, base_url="http://127.0.0.1:8000", headers=HEADERS,
        client=("127.0.0.1", 54321),
    ) as client:
        yield client


def sign_in(client, profile="osu-developer"):
    response = client.post("/api/processing/auth/dev/login", json={"profile": profile})
    assert response.status_code == 200, response.text
    result = response.json()
    client.headers["Authorization"] = f"Bearer {result['access_token']}"
    return result


@pytest.mark.parametrize("mode", ["", "disabled", "mock", "DEV", "development"])
def test_unknown_auth_mode_fails_closed(monkeypatch, mode):
    monkeypatch.setenv("AUTH_MODE", mode)
    with pytest.raises(api_auth.AuthConfigurationError):
        api_auth.authentication_mode()


def test_default_mode_is_entra(monkeypatch):
    monkeypatch.delenv("AUTH_MODE", raising=False)
    assert api_auth.authentication_mode() == "entra"


@pytest.mark.parametrize("environment,key", [
    ("production", KEY), ("test", KEY), ("", KEY),
    ("development", ""), ("development", "a" * 63),
    ("development", "z" * 64), ("development", "a" * 65),
])
def test_invalid_local_configuration_rejected(monkeypatch, environment, key):
    monkeypatch.setenv("APP_ENV", environment)
    monkeypatch.setenv("OJPC_LOCAL_DEV_KEY", key)
    with pytest.raises(api_auth.AuthConfigurationError):
        dev_auth.local_secret()


def test_dev_import_outside_dedicated_runner_fails():
    environment = {
        **os.environ, "PYTHONPATH": str(ROOT / "src"), "AUTH_MODE": "dev",
        "APP_ENV": "development", "OJPC_LOCAL_DEV_KEY": KEY,
    }
    result = subprocess.run(
        [sys.executable, "-c", "import api.server"], cwd=ROOT, env=environment,
        capture_output=True, text=True, timeout=15,
    )
    assert result.returncode != 0
    assert "registered 127.0.0.1:8000 listening socket" in result.stderr
    assert KEY not in result.stderr


@pytest.mark.parametrize("host,listen", [("0.0.0.0", True), ("127.0.0.1", False)])
def test_registration_rejects_nonlocal_or_nonlistening_socket(host, listen):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        listener.bind((host, 8000))
        if listen:
            listener.listen(1)
        with pytest.raises(api_auth.AuthConfigurationError):
            dev_auth.register_local_listener(listener)


def test_registration_rejects_wrong_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen(1)
        with pytest.raises(api_auth.AuthConfigurationError):
            dev_auth.register_local_listener(listener)


def test_closed_registered_listener_denies_access(local_app, local_client):
    local_app[3].close()
    response = local_client.get("/api/processing/auth/dev")
    assert response.status_code == 403


@pytest.mark.parametrize("header,value", [
    ("Host", "attacker.invalid:8000"), ("Host", "localhost"),
    ("Host", "127.0.0.1:8080"), ("Host", "localhost:8000.attacker.invalid"),
    ("Origin", "https://attacker.invalid"), ("Origin", "null"),
    ("Origin", "http://localhost:5173.attacker.invalid"),
    ("Origin", "http://127.0.0.1:5173"),
    ("X-OJPC-Local-Dev", "invalid"), ("X-OJPC-Local-Dev", "cd" * 32),
])
def test_all_local_routes_gate_host_origin_and_secret(local_client, header, value):
    for path in ("/api/processing/health", "/api/processing/auth/dev", "/api/processing/cases"):
        response = local_client.get(path, headers={header: value})
        assert response.status_code == 403
        assert response.headers["Cache-Control"] == "no-store"
        assert KEY not in response.text


@pytest.mark.parametrize("header", ["Origin", "X-OJPC-Local-Dev"])
def test_missing_local_header_denied(local_client, header):
    del local_client.headers[header]
    assert local_client.get("/api/processing/auth/dev").status_code == 403


def test_duplicate_local_headers_denied(local_client):
    response = local_client.get("/api/processing/auth/dev", headers=[
        ("Origin", "http://localhost:5173"), ("Origin", "https://attacker.invalid"),
    ])
    assert response.status_code == 403


@pytest.mark.parametrize("header", ["Forwarded", "X-Forwarded-Host", "X-Forwarded-For", "X-Forwarded-Proto", "X-Forwarded-Port"])
def test_forwarded_headers_denied(local_client, header):
    assert local_client.get("/api/processing/auth/dev", headers={header: "127.0.0.1"}).status_code == 403


@pytest.mark.parametrize("server", [("0.0.0.0", 8000), ("192.0.2.1", 8000), ("127.0.0.1", 8080)])
def test_server_socket_address_must_match_registered_listener(local_app, server):
    request = Request({
        "type": "http", "method": "GET", "path": "/api/processing/auth/dev",
        "client": ("127.0.0.1", 12345), "server": server,
        "headers": [(b"host", b"localhost:8000"), (b"origin", b"http://localhost:5173"), (b"x-ojpc-local-dev", KEY.encode())],
    })
    with pytest.raises(api_auth.AccessDenied) as denied:
        dev_auth.check_local_request(request)
    assert denied.value.status == 403


def test_nonloopback_peer_denied_despite_valid_headers(local_app):
    with TestClient(
        local_app[0].app, base_url="http://127.0.0.1:8000", headers=HEADERS,
        client=("203.0.113.5", 54321),
    ) as client:
        assert client.get("/api/processing/auth/dev").status_code == 403


def test_discovery_health_and_no_secret_in_responses(local_client):
    result = local_client.get("/api/processing/auth/dev")
    assert result.status_code == 200
    assert result.json() == {
        "mode": "dev", "profiles": [
            {"id": "osu-developer", "name": "Synthetic OSU Developer"},
            {"id": "ojpc-staff", "name": "Synthetic OJPC Staff"},
            {"id": "ojpc-attorney", "name": "Synthetic OJPC Attorney"},
            {"id": "ojpc-rule-editor", "name": "Synthetic OJPC Rule Editor"},
        ],
    }
    assert result.headers["Cache-Control"] == "no-store"
    assert KEY not in result.text
    assert local_client.get("/api/processing/health").status_code == 200


@pytest.mark.parametrize("payload", [
    {"profile": "administrator"}, {"profile": "osu-developer", "roles": ["admin"]},
    {"profile": "ojpc-staff", "permissions": ["rules:write"]},
    {"profile": "ojpc-staff", "email": "real@osu.edu"}, {}, {"profile": None},
])
def test_login_rejects_unknown_profiles_and_browser_claims(local_client, payload):
    response = local_client.post("/api/processing/auth/dev/login", json=payload)
    assert response.status_code == 422


@pytest.mark.parametrize("profile,tid,oid,role", [
    ("osu-developer", "22222222-2222-4222-8222-222222222222", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "admin"),
    ("ojpc-staff", "11111111-1111-4111-8111-111111111111", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "staff"),
    ("ojpc-attorney", "11111111-1111-4111-8111-111111111111", "cccccccc-cccc-4ccc-8ccc-cccccccccccc", "attorney"),
    ("ojpc-rule-editor", "11111111-1111-4111-8111-111111111111", "dddddddd-dddd-4ddd-8ddd-dddddddddddd", "rule_editor"),
])
def test_login_and_me_use_fixed_synthetic_server_identity(local_client, local_app, profile, tid, oid, role):
    login = sign_in(local_client, profile)
    assert len(login["access_token"]) == 43
    assert login["expires_at"] == int(local_app[1][0]) + 900
    assert login["user"]["tid"] == tid
    assert login["user"]["oid"] == oid
    assert login["user"]["email"].endswith("@example.invalid")
    assert login["user"]["roles"] == [role]
    assert local_client.get("/api/processing/auth/me").json() == login["user"]
    assert local_client.get("/api/processing/cases").status_code == 200
    assert local_client.get("/api/processing/rulesets").status_code == 200


def test_every_protected_route_requires_local_session(local_app, local_client):
    public = {
        ("GET", "/api/processing/health"), ("GET", "/api/processing/auth/dev"),
        ("POST", "/api/processing/auth/dev/login"),
    }
    for route in local_app[0].app.routes:
        for method in route.methods:
            if (method, route.path) not in public:
                path = route.path.replace("{doc_id}", "local-SYN-1001").replace("{version}", "draft")
                assert local_client.request(method, path).status_code == 401, (method, path)


@pytest.mark.parametrize("authorization", [None, "Basic abc", "Bearer", "Bearer not-a-session", "Bearer " + "a" * 43])
def test_invalid_sessions_denied(local_client, authorization):
    headers = {"Authorization": authorization} if authorization else {}
    assert local_client.get("/api/processing/auth/me", headers=headers).status_code == 401


def test_session_expiration_logout_and_independent_sessions(local_client, local_app):
    first = sign_in(local_client)
    second = sign_in(local_client, "ojpc-staff")
    local_client.headers["Authorization"] = f"Bearer {first['access_token']}"
    assert local_client.post("/api/processing/auth/dev/logout").status_code == 200
    assert local_client.get("/api/processing/auth/me").status_code == 401
    local_client.headers["Authorization"] = f"Bearer {second['access_token']}"
    assert local_client.get("/api/processing/auth/me").status_code == 200
    local_app[1][0] = second["expires_at"]
    assert local_client.get("/api/processing/cases").status_code == 401


def test_token_from_another_service_or_process_is_rejected(local_client):
    other_service = dev_auth.DevSessionStore()
    token = other_service.login("osu-developer")["access_token"]
    response = local_client.get("/api/processing/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 401


def test_entra_validator_never_accepts_development_session(local_client):
    token = sign_in(local_client)["access_token"]
    settings = api_auth.AuthSettings(
        frozenset({"11111111-1111-4111-8111-111111111111"}),
        "33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444", "access_as_user",
    )
    with pytest.raises(api_auth.AccessDenied) as denied:
        api_auth.EntraTokenValidator(settings).authenticate(token)
    assert denied.value.status == 401


def test_dev_sessions_never_accept_jwt_tokens(local_client):
    assert local_client.get("/api/processing/auth/me", headers={"Authorization": "Bearer eyJhbGciOiJSUzI1NiJ9.eyJ0aWQiOiJmYWtlIn0.invalid"}).status_code == 401


def test_staff_cannot_mutate_any_rules_endpoint(local_app, local_client):
    sign_in(local_client, "ojpc-staff")
    for route in local_app[0].app.routes:
        if route.path.startswith("/api/processing/rulesets"):
            for method in route.methods - {"GET", "HEAD"}:
                path = route.path.replace("{version}", "draft")
                assert local_client.request(method, path, json={}).status_code == 403, (method, path)


def test_developer_can_create_and_edit_rule_draft(local_client):
    sign_in(local_client, "osu-developer")
    listing = local_client.get("/api/processing/rulesets").json()
    source = listing["rulesets"][0]["version"]
    version = "local-development-test"
    response = local_client.post("/api/processing/rulesets", json={
        "source_version": source, "new_version": version, "effective_from": "2020-01-01",
    })
    assert response.status_code == 200, response.text
    assert response.json()["ruleset"]["status"] == "draft"

    notes = "Synthetic developer draft edit"
    response = local_client.patch(f"/api/processing/rulesets/{version}", json={"notes": notes})
    assert response.status_code == 200, response.text
    assert response.json()["ruleset"]["notes"] == notes
    stored = local_client.get(f"/api/processing/rulesets/{version}")
    assert stored.status_code == 200
    assert stored.json()["ruleset"]["notes"] == notes


def test_developer_cannot_edit_or_delete_published_rules(local_app, local_client):
    sign_in(local_client, "osu-developer")
    version = local_client.get("/api/processing/rulesets").json()["rulesets"][0]["version"]
    # Publishing is an administrative process, so prepare this state only in
    # the fixture's temporary DB; every attempted mutation uses the real API.
    connection = local_app[0]._connection
    connection.execute("UPDATE rulesets SET status = 'published' WHERE version = ?", (version,))
    connection.commit()
    endpoint = f"/api/processing/rulesets/{version}"
    original = local_client.get(endpoint).json()
    assert original["ruleset"]["status"] == "published"
    assert original["ruleset"]["editable"] is False

    for method, suffix, body in [
        ("PATCH", "", {"notes": "Forbidden published edit"}),
        ("DELETE", "", {}),
        ("PUT", "/degree", {"section": "2913.02", "degree": "F5"}),
        ("PUT", "/flag", {"section": "2913.02", "flag": "theft_in_office", "present": True}),
        ("PUT", "/waiting-period", {"remedy": "seal", "level": "M", "months": 24}),
    ]:
        response = local_client.request(method, endpoint + suffix, json=body)
        assert response.status_code == 409, (method, suffix, response.text)
        assert "published" in response.json()["detail"]
        assert local_client.get(endpoint).json() == original


def test_temporary_seed_and_stored_search_never_touch_real_data_or_courts(local_app, local_client):
    sign_in(local_client, "ojpc-staff")
    cases = local_client.get("/api/processing/cases").json()["cases"]
    assert {case["case_number"] for case in cases} == dev_data.CASE_NUMBERS
    database_files = local_app[0]._connection.execute("PRAGMA database_list").fetchall()
    assert all("ojpc-local-demo-" in row[2] for row in database_files)
    for refresh in (False, True):
        response = local_client.post("/api/processing/search", json={"case_number": "SYN-1001", "force_refresh": refresh})
        assert response.status_code == 200
        assert response.json()["source"] == "database"
    assert local_client.get("/api/processing/eligibility").status_code == 200


def test_temporary_database_is_deleted_at_shutdown(local_app):
    module = local_app[0]
    with TestClient(module.app, base_url="http://127.0.0.1:8000", headers=HEADERS):
        directory = Path(module._database_file).parent
        assert directory.exists()
    assert not directory.exists()


@pytest.mark.parametrize("case_number", ["B2400001", "C/2024/0001", "SYN-1013", "SYN-9999", "https://courtclerk.org"])
def test_live_search_and_documents_disabled(local_client, case_number):
    sign_in(local_client)
    assert local_client.post("/api/processing/search", json={"case_number": case_number, "force_refresh": True}).status_code == 422
    assert local_client.get("/api/processing/cases/documents", params={"case_number": case_number}).status_code == 422


def test_live_name_search_disabled_without_ending_the_session(local_client):
    sign_in(local_client)
    search = local_client.post("/api/processing/search/name", json={"last_name": "Example"})
    attach = local_client.post(
        "/api/processing/clients/from-name",
        json={"full_name": "Example, Morgan", "case_numbers": ["B 2400001"]},
    )
    for response in (search, attach):
        assert response.status_code == 422
        assert "live court site" in response.json()["detail"]
    assert local_client.get("/api/processing/cases").status_code == 200


def test_only_synthetic_document_downloads(local_client):
    sign_in(local_client)
    response = local_client.get("/api/processing/cases/documents", params={"case_number": "SYN-1001"})
    assert response.status_code == 200
    document_id = response.json()["documents"][0]["doc_id"]
    pdf = local_client.get(f"/api/processing/cases/documents/{document_id}")
    assert pdf.status_code == 200
    assert pdf.content.startswith(b"%PDF-1.4")
    assert b"SYNTHETIC LOCAL DEVELOPMENT" in pdf.content
    assert pdf.headers["Cache-Control"] == "no-store"
    assert local_client.get("/api/processing/cases/documents/real-court-document").status_code == 404
    # Autofill must not reach the Clerk either: no history, nothing to read.
    autofill = response.json()["autofill"]
    assert (autofill["doc_ids"], autofill["history_findings"], autofill["error"]) == ([], [], None)
    page = local_client.get(f"/api/processing/cases/documents/{document_id}/pages/1")
    assert page.status_code == 200
    assert page.headers["Cache-Control"] == "no-store"
    for suffix in ("facts", "pages/1"):
        assert local_client.get(f"/api/processing/cases/documents/real-court-document/{suffix}").status_code == 404


def test_chs_export_has_verifiable_local_signature_and_synthetic_data(local_client):
    sign_in(local_client)
    case_id = local_client.get("/api/processing/cases").json()["cases"][0]["id"]
    response = local_client.post("/api/processing/cases/export", json={"case_id": case_id})
    assert response.status_code == 200, response.text
    signed = response.content
    with zipfile.ZipFile(io.BytesIO(signed)) as archive:
        comment = archive.comment
        assert comment.startswith(b"OJPC-LOCAL-DEV:v1:")
        assert len(comment) == 82
    normalized = signed[:-(len(comment) + 2)] + b"\x00\x00"
    assert normalized[-22:-18] == b"PK\x05\x06"
    assert struct.unpack("<H", signed[-len(comment)-2:-len(comment)])[0] == len(comment)
    expected = hmac.new(bytes.fromhex(KEY), normalized, hashlib.sha256).hexdigest()
    assert comment == f"OJPC-LOCAL-DEV:v1:{expected}".encode("ascii")
    workbook = load_workbook(io.BytesIO(signed))
    values = [str(cell.value) for row in workbook.active for cell in row if cell.value is not None]
    assert any("SYN-1001" in value for value in values)
    assert hmac.new(bytes.fromhex("cd" * 32), normalized, hashlib.sha256).hexdigest() != expected
    tampered = normalized.replace(b"PK", b"PZ", 1)
    assert hmac.new(bytes.fromhex(KEY), tampered, hashlib.sha256).hexdigest() != expected
    assert response.headers["Cache-Control"] == "no-store"


@pytest.mark.parametrize("data", [b"not-an-xlsx", b"PK\x05\x06" + b"\x00" * 18])
def test_export_signer_rejects_invalid_archives(monkeypatch, data):
    monkeypatch.setenv("APP_ENV", "development")
    monkeypatch.setenv("OJPC_LOCAL_DEV_KEY", KEY)
    with pytest.raises((ValueError, zipfile.BadZipFile)):
        dev_data.sign_dev_workbook(data)
