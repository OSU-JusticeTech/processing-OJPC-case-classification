"""Reading and editing a ruleset from the law-rules screen.

The invariants under test are the ones that make the screen safe to hand to a
paralegal: a draft is the only thing it can write to, a draft cannot move an
answer the live ruleset is giving, and the export round-trips through the
seeder so the file it produces is actually loadable.
"""

from __future__ import annotations

import sqlite3
import sys
from pathlib import Path

import pytest

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from db.connection import apply_rules_schema, apply_schema  # noqa: E402
from eligibility import rules_admin  # noqa: E402
from eligibility.seed import seed_ruleset  # noqa: E402

SEEDED = "2025-10"


@pytest.fixture()
def connection() -> sqlite3.Connection:
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    apply_schema(conn)
    apply_rules_schema(conn)
    seed_ruleset(conn)
    yield conn
    conn.close()


@pytest.fixture()
def draft(connection: sqlite3.Connection) -> str:
    rules_admin.create_draft(
        connection,
        source_version=SEEDED,
        new_version="2026-01-draft",
        effective_from="2026-01-01",
    )
    return "2026-01-draft"


def test_the_seeded_ruleset_is_listed_and_is_not_editable(connection):
    """It is reloaded from its JSON file on every restart.

    An edit written into it would survive until the next restart and then
    disappear without a trace, which is worse than refusing it.
    """
    rulesets = rules_admin.list_rulesets(connection)
    seeded = next(r for r in rulesets if r["version"] == SEEDED)
    assert seeded["status"] == "in_review"
    assert seeded["editable"] is False


def test_a_published_ruleset_cannot_be_edited(connection):
    """An answer already given to an attorney has to stay reproducible."""
    connection.execute(
        "UPDATE rulesets SET status = 'published' WHERE version = ?", (SEEDED,)
    )
    connection.commit()
    with pytest.raises(rules_admin.RulesetNotEditable) as exc:
        rules_admin.set_waiting_period(
            connection, version=SEEDED, remedy="seal", level="M", months=24
        )
    # The remedy differs from the in_review case, so the message has to say
    # which situation this is.
    assert "published" in str(exc.value)


def test_detail_returns_every_offence_not_only_the_flagged_ones(connection):
    """"Caught by no exclusion" is a classification a reviewer must be able to see.

    The seed's own notes say a statute absent from the list is reported as
    needs_review, so an unflagged row carries real meaning.
    """
    detail = rules_admin.ruleset_detail(connection, SEEDED)
    assert len(detail["offenses"]) == 96
    assert any(not o["flags"] for o in detail["offenses"])
    assert len(detail["waiting_periods"]) == 10


def test_a_draft_copies_the_flags_and_periods_it_was_started_from(connection, draft):
    source = rules_admin.ruleset_detail(connection, SEEDED)
    copy = rules_admin.ruleset_detail(connection, draft)
    assert copy["ruleset"]["status"] == "draft"
    assert copy["ruleset"]["editable"] is True
    assert copy["waiting_periods"] == source["waiting_periods"]
    assert [o["flags"] for o in copy["offenses"]] == [
        o["flags"] for o in source["offenses"]
    ]


def test_starting_a_draft_leaves_the_source_in_force(connection, draft):
    """Closing the old effective window is part of publishing, not drafting.

    Doing it here would retire the rules currently answering questions the
    moment somebody opened a draft to look at it.
    """
    source = rules_admin.ruleset_detail(connection, SEEDED)["ruleset"]
    assert source["effective_to"] is None
    assert source["status"] == "in_review"


def test_a_version_string_already_in_use_is_refused(connection, draft):
    with pytest.raises(rules_admin.RulesetAdminError):
        rules_admin.create_draft(
            connection,
            source_version=SEEDED,
            new_version=draft,
            effective_from="2026-02-01",
        )


def test_a_draft_degree_does_not_move_the_live_rulesets_degree(connection, draft):
    """The reason ruleset_offense_degrees exists.

    `offenses` rows are shared by every ruleset, so writing the edit there
    would change the degree the in_review ruleset uses the instant somebody
    typed into a draft.
    """
    before = next(
        o
        for o in rules_admin.ruleset_detail(connection, SEEDED)["offenses"]
        if o["section"] == "2913.02" and o["subsection"] == ""
    )
    assert before["degree"] == "varies"

    rules_admin.set_offense_degree(
        connection,
        version=draft,
        section="2913.02",
        degree="F5",
        degree_citation="R.C. 2913.02(B)(2)",
        degree_note="Test edit.",
    )

    live = next(
        o
        for o in rules_admin.ruleset_detail(connection, SEEDED)["offenses"]
        if o["section"] == "2913.02" and o["subsection"] == ""
    )
    assert live["degree"] == "varies", "the live ruleset must not have moved"
    assert live["degree_overridden"] is False

    edited = next(
        o
        for o in rules_admin.ruleset_detail(connection, draft)["offenses"]
        if o["section"] == "2913.02" and o["subsection"] == ""
    )
    assert edited["degree"] == "F5"
    assert edited["degree_citation"] == "R.C. 2913.02(B)(2)"
    assert edited["degree_overridden"] is True


def test_a_degree_edit_is_idempotent_rather_than_duplicating(connection, draft):
    for degree in ("F5", "F4", "F3"):
        rules_admin.set_offense_degree(
            connection, version=draft, section="2913.02", degree=degree
        )
    count = connection.execute(
        "SELECT COUNT(*) FROM ruleset_offense_degrees"
    ).fetchone()[0]
    assert count == 1
    edited = next(
        o
        for o in rules_admin.ruleset_detail(connection, draft)["offenses"]
        if o["section"] == "2913.02" and o["subsection"] == ""
    )
    assert edited["degree"] == "F3"


def test_an_unknown_degree_is_refused(connection, draft):
    with pytest.raises(rules_admin.RulesetAdminError):
        rules_admin.set_offense_degree(
            connection, version=draft, section="2913.02", degree="felony-5"
        )


def test_clearing_a_degree_is_allowed_and_means_not_yet_read(connection, draft):
    rules_admin.set_offense_degree(
        connection, version=draft, section="2913.02", degree=None
    )
    edited = next(
        o
        for o in rules_admin.ruleset_detail(connection, draft)["offenses"]
        if o["section"] == "2913.02" and o["subsection"] == ""
    )
    assert edited["degree"] is None
    assert edited["degree_overridden"] is True


def test_an_unknown_statute_is_refused_rather_than_created(connection, draft):
    """Mapping runs off `offenses`, so inventing a row here would be invisible.

    A charge whose statute is absent from the ruleset is reported as
    needs_review on purpose. Letting this endpoint create a statute identity
    would turn a typo into a silently unflagged offence.
    """
    with pytest.raises(rules_admin.RulesetAdminError):
        rules_admin.set_offense_degree(
            connection, version=draft, section="9999.99", degree="F5"
        )


def test_a_flag_can_be_added_and_removed_on_a_draft_only(connection, draft):
    rules_admin.set_offense_flag(
        connection,
        version=draft,
        section="2913.02",
        flag="theft_in_office",
        present=True,
        note="Test.",
    )
    edited = next(
        o
        for o in rules_admin.ruleset_detail(connection, draft)["offenses"]
        if o["section"] == "2913.02" and o["subsection"] == ""
    )
    assert "theft_in_office" in edited["flags"]

    rules_admin.set_offense_flag(
        connection,
        version=draft,
        section="2913.02",
        flag="theft_in_office",
        present=False,
    )
    cleared = next(
        o
        for o in rules_admin.ruleset_detail(connection, draft)["offenses"]
        if o["section"] == "2913.02" and o["subsection"] == ""
    )
    assert "theft_in_office" not in cleared["flags"]

    with pytest.raises(rules_admin.RulesetNotEditable):
        rules_admin.set_offense_flag(
            connection,
            version=SEEDED,
            section="2913.02",
            flag="theft_in_office",
            present=True,
        )


def test_a_draft_flag_does_not_move_the_live_rulesets_flags(connection, draft):
    rules_admin.set_offense_flag(
        connection,
        version=draft,
        section="2903.13",
        flag="offense_of_violence",
        present=False,
    )
    live = next(
        o
        for o in rules_admin.ruleset_detail(connection, SEEDED)["offenses"]
        if o["section"] == "2903.13" and o["subsection"] == ""
    )
    assert "offense_of_violence" in live["flags"]


def test_an_unknown_flag_is_refused(connection, draft):
    with pytest.raises(rules_admin.RulesetAdminError):
        rules_admin.set_offense_flag(
            connection,
            version=draft,
            section="2913.02",
            flag="offence_of_violence",  # British spelling is not the column value
            present=True,
        )


def test_a_waiting_period_can_be_changed_on_a_draft(connection, draft):
    rules_admin.set_waiting_period(
        connection,
        version=draft,
        remedy="seal",
        level="M",
        months=24,
        citation="R.C. 2953.32(B)(1)(a)",
    )
    period = next(
        p
        for p in rules_admin.ruleset_detail(connection, draft)["waiting_periods"]
        if p["remedy"] == "seal" and p["level"] == "M"
    )
    assert period["months"] == 24

    live = next(
        p
        for p in rules_admin.ruleset_detail(connection, SEEDED)["waiting_periods"]
        if p["remedy"] == "seal" and p["level"] == "M"
    )
    assert live["months"] == 12, "the live ruleset must not have moved"


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("remedy", "vacate"),
        ("level", "F2"),
        ("measured_from", "conviction"),
    ],
)
def test_a_waiting_period_outside_the_schemas_vocabulary_is_refused(
    connection, draft, field, value
):
    kwargs = {
        "remedy": "seal",
        "level": "M",
        "months": 12,
        "measured_from": "discharge",
        field: value,
    }
    with pytest.raises(rules_admin.RulesetAdminError):
        rules_admin.set_waiting_period(connection, version=draft, **kwargs)


def test_a_negative_waiting_period_is_refused(connection, draft):
    with pytest.raises(rules_admin.RulesetAdminError):
        rules_admin.set_waiting_period(
            connection, version=draft, remedy="seal", level="M", months=-1
        )


def test_a_malformed_effective_date_is_refused(connection):
    with pytest.raises(rules_admin.RulesetAdminError):
        rules_admin.create_draft(
            connection,
            source_version=SEEDED,
            new_version="bad-date",
            effective_from="01/01/2026",
        )


def test_meta_edits_touch_only_the_fields_sent(connection, draft):
    before = rules_admin.ruleset_detail(connection, draft)["ruleset"]
    after = rules_admin.update_ruleset_meta(
        connection, version=draft, notes="Replaced notes."
    )["ruleset"]
    assert after["notes"] == "Replaced notes."
    assert after["effective_from"] == before["effective_from"]
    assert after["source_citation"] == before["source_citation"]


def test_discarding_refuses_anything_that_is_not_a_draft(connection):
    with pytest.raises(rules_admin.RulesetNotEditable):
        rules_admin.discard_draft(connection, version=SEEDED)


def test_discarding_a_draft_leaves_the_source_intact(connection, draft):
    rules_admin.discard_draft(connection, version=draft)
    versions = {r["version"] for r in rules_admin.list_rulesets(connection)}
    assert draft not in versions
    assert SEEDED in versions
    # The source's own flags and periods are per-ruleset rows that the draft
    # held copies of, so a delete scoped by the wrong id would take them too.
    assert len(rules_admin.ruleset_detail(connection, SEEDED)["waiting_periods"]) == 10


def test_the_export_round_trips_through_the_seeder(connection, draft, tmp_path):
    """The export is only useful if the file it produces actually loads.

    This is the whole promotion path: edit a draft, export, commit the file,
    and a reseed picks the change up. A shape the seeder cannot read would
    break that silently, at the point where the change is supposed to become
    the audit trail.
    """
    rules_admin.set_offense_degree(
        connection,
        version=draft,
        section="2913.02",
        degree="F5",
        degree_citation="R.C. 2913.02(B)(2)",
        degree_note="Exported.",
    )
    rules_admin.set_waiting_period(
        connection, version=draft, remedy="seal", level="M", months=24
    )
    seed = rules_admin.export_seed(connection, draft)

    # in_review, not draft: committing the file is what submits it for review,
    # and select_ruleset ignores a draft outright, so a file exported as one
    # would load and then never be used.
    assert seed["status"] == "in_review"
    assert seed["version"] == draft
    assert len(seed["offenses"]) == 96

    fresh = sqlite3.connect(":memory:")
    fresh.row_factory = sqlite3.Row
    apply_schema(fresh)
    apply_rules_schema(fresh)
    seed_ruleset(fresh, seed)

    loaded = rules_admin.ruleset_detail(fresh, draft)
    theft = next(
        o
        for o in loaded["offenses"]
        if o["section"] == "2913.02" and o["subsection"] == ""
    )
    assert theft["degree"] == "F5"
    assert theft["degree_note"] == "Exported."
    period = next(
        p
        for p in loaded["waiting_periods"]
        if p["remedy"] == "seal" and p["level"] == "M"
    )
    assert period["months"] == 24
    fresh.close()


def test_the_export_preserves_a_flags_fact_check_marker(connection, draft):
    """needs_fact_check is the difference between a bar and a question.

    Dropping it on export would turn "sexually oriented only if the facts
    establish sexual motivation" into a flat exclusion.
    """
    seed = rules_admin.export_seed(connection, draft)
    murder = next(
        o for o in seed["offenses"] if o["section"] == "2903.02"
    )
    assert murder["flags"]["sexually_oriented"]["needs_fact_check"] == 1
    assert murder["flags"]["sexually_oriented"]["note"]


def test_a_draft_cannot_be_selected_to_answer_a_question(connection, draft):
    """A half-finished draft must not reach an attorney.

    select_ruleset allows 'published' and 'in_review' only, so this holds by
    construction rather than by anything this module does. It is asserted here
    because the whole editing design leans on it.
    """
    from eligibility import RulesetUnavailable, select_ruleset

    with pytest.raises(RulesetUnavailable):
        select_ruleset(
            connection, version=draft, require_published=False
        )
