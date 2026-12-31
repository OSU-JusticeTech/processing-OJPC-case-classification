"""People, and putting two of them together when they turn out to be one.

Case-first ownership keeps unrelated lookups apart. These cover the other
half: listing who is in the database, and merging on a reviewer's say-so.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

pytestmark = pytest.mark.usefixtures("authorized_processing_api")


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("OJPC_DB_PATH", str(tmp_path / "test.sqlite"))
    monkeypatch.delenv("OJPC_REQUIRE_PUBLISHED_RULESET", raising=False)

    from api import server as api_server

    with TestClient(api_server.app) as test_client:
        yield test_client


def _person(connection, name: str, case_number: str, statute: str, degree: str):
    from eligibility.seed import map_charges_to_offenses

    client_id = int(
        connection.execute(
            "INSERT INTO clients (full_name) VALUES (?) RETURNING id", (name,)
        ).fetchone()[0]
    )
    case_id = int(
        connection.execute(
            "INSERT INTO cases (client_id, court, case_number, status,"
            " case_category) VALUES (?, 'Hamilton County', ?, 'closed',"
            " 'criminal') RETURNING id",
            (client_id, case_number),
        ).fetchone()[0]
    )
    connection.execute(
        "INSERT INTO charges (case_id, raw_offense_text, raw_statute_code,"
        " degree, outcome, final_discharge_date, money_owed)"
        " VALUES (?, ?, ?, ?, 'convicted', '2015-01-15', 0)",
        (case_id, statute, statute, degree),
    )
    connection.commit()
    map_charges_to_offenses(connection)
    return client_id, case_id


def test_people_with_no_cases_are_not_listed(client):
    """The app makes one empty record at startup; it is bookkeeping."""
    body = client.get("/api/processing/clients").json()

    assert body["clients"] == []


def test_each_person_lists_what_they_hold(client):
    from api import server as api_server

    connection = api_server._connection
    _person(connection, "ALICE EXAMPLE", "B 1000001", "2913.02", "F3")
    _person(connection, "BOB OTHER", "B 2000002", "2911.01", "F1")

    people = client.get("/api/processing/clients").json()["clients"]

    assert [p["full_name"] for p in people] == ["ALICE EXAMPLE", "BOB OTHER"]
    assert people[0]["case_count"] == 1
    assert people[0]["case_numbers"] == ["B 1000001"]


def test_merging_moves_the_cases_and_keeps_the_other_name(client):
    from api import server as api_server

    connection = api_server._connection
    keep, _ = _person(connection, "JOHN SMITH", "B 1000001", "2913.02", "F3")
    gone, _ = _person(connection, "JOHN A SMITH", "B 2000002", "2911.01", "F1")

    result = client.post(
        "/api/processing/clients/merge",
        json={"source_client_id": gone, "target_client_id": keep},
    ).json()

    assert result["moved"]["cases"] == 1
    people = client.get("/api/processing/clients").json()["clients"]
    assert len(people) == 1
    assert people[0]["full_name"] == "JOHN SMITH"
    assert people[0]["case_count"] == 2
    # The name the Clerk printed is evidence about who this is, and it is
    # what a later search by name will have to match against.
    assert people[0]["aliases"] == ["JOHN A SMITH"]


def test_a_merged_record_is_assessed_as_one(client):
    """The point of merging: one record, one felony tally."""
    from api import server as api_server

    connection = api_server._connection
    keep, _ = _person(connection, "JOHN SMITH", "B 1000001", "2913.02", "F3")
    gone, _ = _person(connection, "JOHN A SMITH", "B 2000002", "2911.01", "F1")

    before = client.get(f"/api/processing/eligibility?client_id={keep}").json()
    assert len(before["charges"]) == 1

    client.post(
        "/api/processing/clients/merge",
        json={"source_client_id": gone, "target_client_id": keep},
    )

    after = client.get(f"/api/processing/eligibility?client_id={keep}").json()
    assert len(after["charges"]) == 2


def test_a_person_cannot_be_merged_into_themselves(client):
    from api import server as api_server

    keep, _ = _person(
        api_server._connection, "JOHN SMITH", "B 1000001", "2913.02", "F3"
    )

    response = client.post(
        "/api/processing/clients/merge",
        json={"source_client_id": keep, "target_client_id": keep},
    )

    assert response.status_code == 400


def test_merging_an_unknown_person_is_refused(client):
    from api import server as api_server

    keep, _ = _person(
        api_server._connection, "JOHN SMITH", "B 1000001", "2913.02", "F3"
    )

    response = client.post(
        "/api/processing/clients/merge",
        json={"source_client_id": 9999, "target_client_id": keep},
    )

    assert response.status_code == 400
    assert "9999" in response.json()["detail"]
