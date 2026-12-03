# Court PDF field inventory and fill proof of concept

This inventory describes the exact PDFs checked into
`submission-api/src/main/resources/pdf-templates/`, inspected with PDFBox 3.0.8 and checked against
rendered pages. Both files contain **one
page**, including the file named “Packet”. Every field below is on page 1.
Names are case-sensitive, fully qualified AcroForm names used as map keys;
tooltips/alternate names are sometimes misleading and are not the API keys.

The synthetic examples are in `CourtFormDemoService`. Both examples request
**sealing a conviction** and use Alex Example, an invalid all-zero SSN, example
contact details, and an explicitly synthetic charge. They demonstrate filling,
not eligibility decisions or court submission. Applicant signatures, signing
dates, and office-use identifiers remain blank for review and signing.

## Common Pleas: all 36 fields

Template: `HamCo Common Pleas Sealing and Expungement Packet.pdf`

All nine checkboxes accept **`Yes`** (checked) or **`Off`** (unchecked).
They are independent checkboxes, so the caller must enforce the printed
“check only one” rule for sealing versus expungement, and select the applicable
case result. Reasons may have multiple selections.

| Exact PDF field name | Type | Purpose / location |
| --- | --- | --- |
| `v` | Text | Defendant's name in the caption, above “Defendant.” |
| `Judge` | Text | Judge's name in the caption. Left blank; filled in at filing. |
| `Full Name` | Text | Applicant's full name in the personal-information table. |
| `If moving before hearing date please note new address` | Text | New address if the applicant will move before the hearing. |
| `Date of Birth` | Text | Applicant's date of birth. Demo uses `MM/DD/YYYY`. |
| `Social Security` | Text | Applicant's SSN. Demo uses `000-00-0000`. |
| `Phone` | Text | Applicant's phone number. |
| `List anyall cities in which you have lived since the age of 18 including locations of colleges schools military assignments employment locations etc` | Text, multiline | Cities lived in since age 18, including school, military, and employment locations. |
| `Current Place of Employment If not employed current sources of income` | Text, multiline | **Other income when unemployed**, below “If not employed, current source(s) of income”. Despite its name, current employment belongs in `Employment`. |
| `Email Address` | Text | Applicant's email address. |
| `fill_3` | Text | Explanation on the **“other” reason** line; paired with `checkOther`. Its employment tooltip is incorrect. |
| `Case NumberRow1` | Text, multiline | Case number in the single case-details row; repeat the caption number here. |
| `fill_11` | Text, multiline | **Date of result** in the case-details row, for the selected conviction/dismissal/bail-forfeiture result. |
| `fill_12` | Text, multiline | **Charge(s)** in the case-details row. |
| `applicable sealing or expungement requirements under RC Chapter 2953 are met` | Text | **Applicant's signature line**, under the certification. The name describes the preceding printed sentence, not an eligibility entry. Leave blank for signing. |
| `Date` | Text | Applicant's signing date next to the signature. Blank in the demo. |
| `Signature of Applicant` | Digital signature | Misplaced signature widget covering the **attorney-information row**, not the applicant's signature line. Leave unsigned; see defects below. |
| `Supreme Court` | Text | Named for attorney registration number, but its widget actually overlaps the **office-use B.C.I. number** line. Omitted from the demo. |
| `Attorneys Address` | Text | Named for attorney address, but its widget actually overlaps the **office-use F.B.I. number** line. Omitted from the demo. |
| `Phone Number` | Text | Named for attorney phone, but its widget actually overlaps the **office-use control number** line. Omitted from the demo. |
| `Check Box1` | Checkbox | Application for **sealing**. Demo selects this. |
| `Check Box2` | Checkbox | Application for **expungement**. |
| `Text3` | Text | **Aliases, maiden name, and name changes since age 18**, next to Full Name. |
| `Address` | Text | Current street address. |
| `City` | Text | Current address city. |
| `State` | Text | Current address state. |
| `ZIP` | Text | Current address ZIP code. |
| `Employment` | Text | Current place of employment, in the upper employment box. |
| `checkEmployment` | Checkbox | Employment reason for applying. |
| `checkHousing` | Checkbox | Housing reason for applying. |
| `checkEducation` | Checkbox | Education reason for applying. |
| `checkOther` | Checkbox | Other reason for applying; explain in `fill_3`. |
| `checkConviction` | Checkbox | Case result: conviction. Demo selects this. |
| `checkNotGuilty/Dismissal` | Checkbox | Case result: not guilty / dismissal. The slash is part of the field name. |
| `checkBailForfeiture` | Checkbox | Case result: bail forfeiture. |
| `CaseNumbers` | Text | Case number(s) in the caption, top right; distinct from `Case NumberRow1`. |

### Common Pleas template defects

The field names and printed labels disagree in the attorney/office-use area.
PDF coordinates below are in points, measured from the bottom-left of the page:

| Field | Widget rectangle `[left, bottom, right, top]` | Visible placement |
| --- | --- | --- |
| `Signature of Applicant` | `[72, 94.68, 538.92, 111.72]` | Across the attorney row. It is a real digital-signature field, so the text-map service rejects it. |
| `Supreme Court` | `[259.08, 63.6, 316.44, 80.64]` | B.C.I. number in “FOR OFFICE USE ONLY”. |
| `Attorneys Address` | `[372.12, 63.6, 429.36, 80.64]` | F.B.I. number in “FOR OFFICE USE ONLY”. |
| `Phone Number` | `[487.44, 63.6, 544.68, 80.64]` | Office control number. |

There is no correctly positioned fillable text field for the applicant's attorney,
attorney registration number, address, or phone. The demo leaves these widgets
untouched. Repairing the source template's attorney widgets is separate work;
do not put attorney information into the office-use area based on a field name.
The actual applicant signature line is the long-named **text** field documented
above. The checked-in template is not modified by the service.

## Municipal Court: all 31 fields

Template: `HamCo Municipal Court Sealing Expungement.pdf`

All four checkboxes accept **`On`** (checked) or **`Off`** (unchecked), unlike
Common Pleas. Choose exactly one application and fill only its corresponding
result date. These are independent checkboxes, not a radio group.

| Exact PDF field name | Type | Purpose / location |
| --- | --- | --- |
| `CASE NO` | Text | Case number in the caption. |
| `JUDGE` | Text | Judge's name in the caption. Left blank; filled in at filing. |
| `undefined` | Text | **Applicant/defendant's full name**, on the line below “vs”. This form has no other full-name field. |
| `Application to expunge a record of conviction or bail forfeiture pursuant to RC295332` | Checkbox | Expunge a conviction or bail forfeiture; uses `Date of conviction`. |
| `Application to seal a record of conviction or bail forfeiture pursuant to RC295332` | Checkbox | Seal a conviction or bail forfeiture; uses `Date of conviction_2`. Demo selects this. |
| `Application to expunge a record of nonconviction dismissalacquittal pursuant to RC295333` | Checkbox | Expunge a non-conviction (dismissal/acquittal); uses `Date of dismissalacquittal`. |
| `Application to seal a record of nonconviction dismissalacquittal pursuant to RC295333` | Checkbox | Seal a non-conviction (dismissal/acquittal); uses `Date of dismissalacquittal_2`. |
| `Date of conviction` | Text | Result date for **expunging** a conviction/bail forfeiture (first option). |
| `Date of conviction_2` | Text | Result date for **sealing** a conviction/bail forfeiture (second option). Demo uses `06/15/2020`. |
| `Date of dismissalacquittal` | Text | Result date for **expunging** a non-conviction (third option). |
| `Date of dismissalacquittal_2` | Text | Result date for **sealing** a non-conviction (fourth option). |
| `Charges` | Text | Charge(s) for the case. |
| `Address if moving before hearing date please note new address` | Text | The new address if moving before the hearing, otherwise the current street address. This is the form's only street-address field. |
| `City` | Text | Address city. |
| `State` | Text | Address state. |
| `Zip` | Text | Address ZIP code; capitalization differs from Common Pleas. |
| `Phone` | Text | Applicant's phone number. |
| `DOB` | Text | Applicant's date of birth. Demo uses `MM/DD/YYYY`. |
| `Social security number` | Text | Applicant's SSN. Demo uses `000-00-0000`. |
| `List any aliases maiden name andor legal name changes since the age of 18 1` | Text | First line of aliases/name changes, after the printed prompt. |
| `List any aliases maiden name andor legal name changes since the age of 18 2` | Text | Second line of aliases/name changes, on the full-width continuation line. |
| `assignments employment locations etc` | Text | **All cities/states lived in since age 18**, including schools, military assignments, and employment locations. The name is only the end of the printed prompt. |
| `Current place of employment` | Text | Current employer. |
| `If not employed current sources of income` | Text | Sources of income when unemployed. |
| `DATE` | Text | Applicant's signing date. Blank in the demo. |
| `For Office Only Control Number` | Text | Court office-use control number. Blank in the demo. |
| `Signature1_es_:signer:signature` | Text | Applicant's signature line. Despite the name, this is a text field, not a PDF digital-signature field. Blank for signing. |
| `Text2` | Text | **Applicant's attorney name**, bottom attorney row. |
| `Text3` | Text | **Attorney's Supreme Court registration number**, bottom attorney row. This name means something different in Common Pleas. |
| `Text4` | Text | **Attorney's address**, bottom attorney row. |
| `Text5` | Text | **Attorney's phone number**, bottom attorney row. |

The current Municipal template is a single-page form. Its visible text and
AcroForm inventory contain no probation questionnaire or probation-related
fields. The reviewed-data Municipal PDF endpoint therefore leaves the
questionnaire out; do not infer probation questions from this template.
Municipal applicant signing fields and attorney details are left blank because
the Review & Edit workflow does not collect those values.

## Shared fill service

`PdfFormService.fill(InputStream template, Map<String, String> values)` returns
the completed PDF as `byte[]`. Both courts call the same implementation. Court
selection and synthetic example values live in `CourtFormDemoService`; reviewed
Common Pleas and Municipal endpoints build court-specific field maps from
request data.

```java
try (InputStream template = resource.getInputStream()) {
    byte[] completed = pdfFormService.fill(template, Map.of(
            "undefined", "Alex Example",
            "CASE NO", "C/20/CRB/00001"));
    // Return completed in a download response.
}
```

The service loads a fresh document per call, generates field appearances using
PDFBox, and keeps fields editable for review. Font and color are preserved.

Text sizing is the same for both templates, whatever each field's template size
(fixed 12pt or auto):

- Every filled text field prints at **12pt** when the value fits. Auto-sized
  template fields no longer grow past 12pt in tall boxes.
- Text that does not fit shrinks until it does. The fit is measured the way
  PDFBox lays text out (padding, cap height and descenders, and for multi-line
  fields every wrapped line), so nothing is clipped.
- Single-line text that would drop below **8pt** wraps onto more lines instead,
  when the box is tall enough for that to print larger.
- The smallest size is 4pt. Below that, very long values could clip, so request
  validation should keep values shorter.
- Omitted fields keep the template's settings, so a later manual edit in a PDF
  viewer still auto-fits.

Some boxes are too small for 8pt even with short values. Common Pleas Date of
Birth, Social Security and Phone are 9.4pt tall and print at about 6.5pt;
City, State and ZIP print at about 7.5pt. Human readability review is still
required. The service does not flatten, sign, submit,
store, or make eligibility decisions. Omitted values are preserved; pass `""`
to clear a text field or `"Off"` to clear a checkbox. It rejects unknown names,
null entries, read-only fields, unsupported field types (including digital
signatures), invalid checkbox export values, and text exceeding a template's
declared maximum length. PDF read/write errors propagate as `IOException`.
It does not silently discard an unrecognized map key. Text values must be
supported by the template font; arbitrary Unicode may require an embedded font.
Callers own the input stream and must close it.

Templates live in `submission-api/src/main/resources/pdf-templates/`, so standard
Maven resource packaging puts them on the classpath under the same
`pdf-templates/` prefix the services load them from.
Classpath streams work both in local development and inside the packaged JAR.
See the [Submission API README](../../submission-api/README.md#municipal-pdf-generation) for the
unified PDF endpoint and how optional fields are filled.

PDFBox implementation references: [3.0 loading and AcroForm migration guide](https://pdfbox.apache.org/3.0/migration.html)
and [AcroForm appearance handling](https://javadoc.io/static/org.apache.pdfbox/pdfbox/3.0.8/org/apache/pdfbox/pdmodel/interactive/form/PDAcroForm.html).
