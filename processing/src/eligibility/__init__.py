"""Ohio sealing / expungement eligibility engine.

Layers:
  inputs.py   typed per-charge input record + the completeness gate
  rules.py    the rules themselves, mirroring the Catala spec
  loader.py   SQLite -> typed inputs
  seed.py     versioned ruleset JSON -> rules tables
  service.py  orchestration, audit trail, UI payload

The normative legal spec is processing/src/decision_logic/ohio_record_eligibility.catala_en.
When the two disagree, the Catala file is right and this engine is the bug.
"""

from .inputs import EligibilityInputs, Missing
from .rules import (
    Condition,
    ConditionStatus,
    Determination,
    Outcome,
    Reason,
    RemedyResult,
    WaitingPeriod,
    evaluate,
)
from .service import (
    ENGINE_VERSION,
    RulesetUnavailable,
    ensure_rules_ready,
    evaluate_client,
    facts_used_from_inputs,
    select_ruleset,
)

__all__ = [
    "ENGINE_VERSION",
    "Condition",
    "ConditionStatus",
    "Determination",
    "EligibilityInputs",
    "Missing",
    "Outcome",
    "Reason",
    "RemedyResult",
    "RulesetUnavailable",
    "WaitingPeriod",
    "ensure_rules_ready",
    "evaluate",
    "evaluate_client",
    "facts_used_from_inputs",
    "select_ruleset",
]
