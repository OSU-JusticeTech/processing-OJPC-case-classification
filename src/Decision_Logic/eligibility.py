from datetime import date
import sqlite3
import sys
from pathlib import Path
import pandas as pd
from ohio_catala_input_data import gather_client_data
import _build.libcatala.python.dates
import _build.libcatala.python.catala_runtime
from _target.python.Ohio_record_eligibility import Ohio_record_eligibility


with sqlite3.connect("OJPC_test2.db") as conn:
    df = gather_client_data(
        conn,
        client_id=1,
        as_of_date="2026-10-21",
        ruleset_version="2025-10",
    )

violent_crime = {
    "2905-01",
    "2909-02",
    "2903-12",
    "2911-11",
    "2903-21",
    "2903-01",
    "2917-02",
    "2911-01",
    "2909-03",
    "2903-13",
    "2911-12A1",
    "2911-12A2",
    "2911-12A3",
    "2919-25",
    "2919-22B1",
    "2919-22B2",
    "2919-22B3",
    "2919-22B4",
    "2921-34",
    "2905-11",
    "2903-11",
    "2907-12",
    "2907-05",
    "2923-161",
    "2917-01",
    "2917-31",
    "2921-03",
    "2921-04",
    "2903-04",
    "2903-22",
    "2903-211",
    "2903-02",
    "2903-34A1",
    "2903-15",
    "2907-02",
    "2917-03",
    "2911-02",
    "2907-03",
    "2903-18",
    "2917-321",
    "2909-24",
    "2905-32",
    "2903-03"
}

sex_crime = {
    "2905-02B",
    "2903-01",
    "2907-21",
    "2905-05B",
    "2919-22B5",
    "2903-11",
    "2907-05",
    "2907-323",
    "2907-07",
    "2903-04A",
    "2905-01",
    "2903-211A3",
    "2903-02",
    "2907-32",
    "2907-321",
    "2907-322",
    "2907-22",
    "2907-09",
    "2907-02",
    "2907-03",
    "2907-06",
    "2905-32",
    "2905-03B",
    "2907-04",
    "2903-03B",
    "2907-08"
}

#Misdemeanor and felony degree inputs
felony = 0
df["catala_has_two_or_more_felonies_any_degree_after_counting_rules"] = False
for deg in df["degree"]:
    if deg[0:1] == 'F':
        felony += 1
        df["catala_misdemeanor_degree"] = 0
        df["catala_felony_degree"] = int(deg[1:2])
    else:
        df["catala_felony_degree"] = 0
        if deg[1:2] == 'M':
            df["catala_misdemeanor_degree"] = 5
        else:
            print(int(deg[1:2]), file=sys.stderr)
            df["catala_misdemeanor_degree"] = int(deg[1:2])
if felony >= 3:
    df["catala_has_two_or_more_felonies_any_degree_after_counting_rules"] = True
record = False
for statute in df["raw_statute_code"]:
    df["catala_is_felony_offense_of_violence"] = (statute in violent_crime)
    df["catala_is_sexually_oriented_offense_under_rc_2950_01"] = (statute in sex_crime)
    df["catala_applicant_subject_to_chapter_2950_requirements"] = (statute in sex_crime)
    if not record:
        record = statute == "2921-43"
    df["catala_statute_code"] = int(statute.partition('-')[0])
    text = statute.partition('-')[2]
    result = ""
    for char in text:
        if char.isdigit():
            result += char
        else:
            break
    df["catala_statute_section"] = int(result)
if record:
    df["catala_record_includes_2921_43"] = True
else:
    df["catala_record_includes_2921_43"] = False

df["catala_final_discharge_date"] = df["final_discharge_date"]
#Likely need to change this, but i believe there is a gap in the data here
df["catala_registry_requirements_end_date"] = df["final_discharge_date"]
df["catala_current_date"] = date.today()

df["catala_victim_under_13_in_offense_circumstances"] = df["victim_under_13"]
df["catala_outstanding_fine_or_fee_that_is_penalty_for_conviction"] = df["money_owed"]
df["catala_has_pending_criminal_charges"] = df["pending_charges"]


df["Eligible"] = False
df["Reasoning"] = ""


#Allow dates to be turned into catala dates
df['catala_final_discharge_date'] = pd.to_datetime(df['catala_final_discharge_date'])
df["catala_final_discharge_date"] = df["catala_final_discharge_date"].dt.strftime('%Y%m%d').astype(int)

for _, row in df.iterrows():
    input_record = OhioRecordEligibilityIn(
        statute_chapter_in=row["catala_statute_code"],
        statute_section_in=row["catala_statute_section"],
        felony_degree_in=Ohio_record_eligibility.Integer(row["catala_felony_degree"]),
        misdemeanor_degree_in=Ohio_record_eligibility.Integer(row["catala_misdemeanor_degree"]),
        is_substantially_similar_municipal_ordinance_in=False,
        is_felony_offense_of_violence_in=row["catala_is_felony_offense_of_violence"],
        is_sexually_oriented_offense_under_rc_2950_01_in=row["catala_is_sexually_oriented_offense_under_rc_2950_01"],
        applicant_subject_to_chapter_2950_requirements_in=row["catala_applicant_subject_to_chapter_2950_requirements"],
        victim_under_13_in_offense_circumstances_in=row["catala_victim_under_13_in_offense_circumstances"],
        has_two_or_more_felonies_any_degree_after_counting_rules_in=row["catala_has_two_or_more_felonies_any_degree_after_counting_rules"],
        final_discharge_date_in=Ohio_record_eligibility.Date(row["catala_final_discharge_date"]),
        current_date_in=Ohio_record_eligibility.Date(row["catala_current_date"]),
        record_includes_2921_43_in=row["catala_record_includes_2921_43"],
        registry_requirements_end_date_in=Ohio_record_eligibility.Date(row["catala_registry_requirements_end_date"]),
        outstanding_fine_or_fee_that_is_penalty_for_conviction_in=row["catala_outstanding_fine_or_fee_that_is_penalty_for_conviction"],
        has_pending_criminal_charges_in=row["catala_has_pending_criminal_charges"],
    )

    result = Ohio_record_eligibility.ohio_record_eligibility(input_record)

    row["Eligible"] = result.sealing_possible or result.expungment_possible
    row["Reasoning"] = char(result.explanation_code)

print(df)