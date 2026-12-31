"""Many requests at once must each see, and write, their own complete data.

The API used to share one SQLite connection between every request thread.
Overlapping requests then returned missing, extra or blank rows, usually with
a 200, so a reviewer could be shown 10 cases out of 12 and not know.
"""

from __future__ import annotations

import sqlite3
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from fastapi.testclient import TestClient

from db.connection import connect, initialize_database, read_snapshot

pytestmark = pytest.mark.usefixtures("authorized_processing_api")

PEOPLE = 12
CHARGES_EACH = 3
WORKERS = 8


@pytest.fixture
def server(tmp_path, monkeypatch):
    monkeypatch.setenv("OJPC_DB_PATH", str(tmp_path / "test.sqlite"))
    monkeypatch.delenv("OJPC_REQUIRE_PUBLISHED_RULESET", raising=False)

    from api import server as api_server

    return api_server


@pytest.fixture
def client(server):
    # Failures come back as 500s, so a test can count them with the rest.
    with TestClient(server.app, raise_server_exceptions=False) as test_client:
        yield test_client


def _seed(connection) -> list[dict]:
    """Invented people, one case each, every charge the same plain theft."""
    from eligibility.seed import map_charges_to_offenses

    people = []
    for n in range(PEOPLE):
        name, number = f"Invented Person {n:02}", f"TEST-{n:03}"
        client_id = connection.execute(
            "INSERT INTO clients (full_name) VALUES (?) RETURNING id", (name,)
        ).fetchone()[0]
        case_id = connection.execute(
            "INSERT INTO cases (client_id, court, case_number, status,"
            " case_category) VALUES (?, 'Test Court', ?, 'closed', 'criminal')"
            " RETURNING id",
            (client_id, number),
        ).fetchone()[0]
        charge_ids = [
            connection.execute(
                "INSERT INTO charges (case_id, count_number, raw_offense_text,"
                " raw_statute_code, degree, outcome, final_discharge_date,"
                " money_owed) VALUES (?, ?, 'THEFT', '2913.02', 'M1',"
                " 'convicted', '2015-01-15', 0) RETURNING id",
                (case_id, count),
            ).fetchone()[0]
            for count in range(1, CHARGES_EACH + 1)
        ]
        people.append(
            {"id": client_id, "name": name, "case": number, "charges": charge_ids}
        )
    connection.commit()
    map_charges_to_offenses(connection)
    return people


def _at_once(jobs):
    """Run every job on a pool of threads that all start together."""
    start = Barrier(WORKERS)

    def worker(mine):
        start.wait(timeout=30)
        return [job() for job in mine]

    with ThreadPoolExecutor(WORKERS) as pool:
        done = pool.map(worker, [jobs[i::WORKERS] for i in range(WORKERS)])
        return [result for results in done for result in results]


def test_overlapping_reads_each_return_the_whole_list(client, server):
    people = _seed(server._connection)
    names = {p["name"] for p in people}
    numbers = {p["case"] for p in people}

    def cases():
        response = client.get("/api/processing/cases")
        rows = response.json()["cases"] if response.status_code == 200 else []
        return response.status_code, len(rows), {r["case_number"] for r in rows}

    def clients():
        response = client.get("/api/processing/clients")
        rows = response.json()["clients"] if response.status_code == 200 else []
        return response.status_code, len(rows), {r["full_name"] for r in rows}

    # Both lists together, because that is what the Stored cases page asks for.
    results = _at_once([cases, clients] * 200)

    wrong = [
        r for r in results if r not in ((200, PEOPLE, numbers), (200, PEOPLE, names))
    ]
    assert wrong == []


def test_overlapping_assessments_and_writes_lose_nothing(client, server):
    people = _seed(server._connection)

    def assess(person):
        body = client.get(
            "/api/processing/eligibility", params={"client_id": person["id"]}
        )
        assert body.status_code == 200, body.text
        found = body.json()["charges"]
        return sorted(c["charge_id"] for c in found) == person["charges"] and all(
            c["default"][remedy]["outcome"]
            for c in found
            for remedy in ("seal", "expunge")
        )

    def answer(person, charge_id):
        body = client.post(
            "/api/processing/facts",
            json={
                "fact_name": "victim_under_13",
                "value": "false",
                "charge_id": charge_id,
            },
        )
        assert body.status_code == 200, body.text
        return (
            sorted(c["charge_id"] for c in body.json()["charges"])
            == person["charges"]
        )

    jobs = []
    for person in people:
        for charge_id in person["charges"]:
            jobs.append(lambda p=person: assess(p))
            jobs.append(lambda p=person, c=charge_id: answer(p, c))
    assert all(_at_once(jobs))

    # And what was stored is whole: one fact per answer, and two results
    # (seal, expunge) per charge for every assessment that was recorded.
    stored = server._connection
    assert stored.execute("SELECT COUNT(*) FROM facts").fetchone()[0] == (
        PEOPLE * CHARGES_EACH
    )
    per_evaluation = [
        row[0]
        for row in stored.execute(
            "SELECT COUNT(er.charge_id) FROM evaluations e"
            " LEFT JOIN evaluation_results er ON er.evaluation_id = e.id"
            " GROUP BY e.id"
        )
    ]
    assert per_evaluation == [CHARGES_EACH * 2] * len(jobs)


def test_a_request_that_fails_part_way_leaves_nothing_behind(
    client, server, monkeypatch
):
    """Its unsaved writes must not be saved by whoever commits next."""
    person = _seed(server._connection)[0]

    def write_then_fail(connection, **_):
        connection.execute("UPDATE clients SET full_name = 'HALF DONE'")
        raise RuntimeError("stopped part way")

    monkeypatch.setattr(server, "merge_clients", write_then_fail)
    failed = client.post(
        "/api/processing/clients/merge",
        json={"source_client_id": 1, "target_client_id": 2},
    )
    assert failed.status_code == 500

    # A later request that commits, on the same record.
    saved = client.post(
        "/api/processing/facts",
        json={
            "fact_name": "victim_under_13",
            "value": "false",
            "charge_id": person["charges"][0],
        },
    )
    assert saved.status_code == 200
    names = {
        c["full_name"] for c in client.get("/api/processing/clients").json()["clients"]
    }
    assert "HALF DONE" not in names and person["name"] in names


def test_every_request_closes_the_connection_it_opened(client, server, monkeypatch):
    opened = []

    def tracked(*args, **kwargs):
        opened.append(connect(*args, **kwargs))
        return opened[-1]

    monkeypatch.setattr(server, "connect", tracked)
    assert client.get("/api/processing/cases").status_code == 200
    assert client.get(
        "/api/processing/cases/lookup", params={"case_number": "NONE"}
    ).status_code == 404

    assert len(opened) == 2
    for connection in opened:
        with pytest.raises(sqlite3.ProgrammingError, match="closed"):
            connection.execute("SELECT 1")


def test_an_in_memory_database_is_refused_at_startup(server, monkeypatch):
    """Each request would open its own empty one."""
    monkeypatch.setenv("OJPC_DB_PATH", ":memory:")
    with pytest.raises(RuntimeError, match="needs a database file"):
        with TestClient(server.app):
            pass


def test_overlapping_requests_can_map_the_same_new_charges(server, client):
    """Every search and validation maps whatever charges are unmapped."""
    from eligibility.seed import map_charges_to_offenses

    path = server._db_path()
    _seed(server._connection)

    def map_all():
        connection = connect(path)
        try:
            map_charges_to_offenses(connection)
        finally:
            connection.close()

    for _ in range(10):
        server._connection.execute("DELETE FROM charge_offenses")
        server._connection.commit()
        _at_once([map_all] * WORKERS)
        assert server._connection.execute(
            "SELECT COUNT(*) FROM charge_offenses"
        ).fetchone()[0] == PEOPLE * CHARGES_EACH


def test_a_read_snapshot_does_not_change_part_way(tmp_path):
    path = tmp_path / "snapshot.sqlite"
    reader, writer = initialize_database(path), connect(path)
    count = "SELECT COUNT(*) FROM clients"
    with read_snapshot(reader):
        assert reader.execute(count).fetchone()[0] == 0
        writer.execute("INSERT INTO clients (full_name) VALUES ('Invented')")
        writer.commit()
        assert reader.execute(count).fetchone()[0] == 0
    assert reader.execute(count).fetchone()[0] == 1
    reader.close()
    writer.close()
