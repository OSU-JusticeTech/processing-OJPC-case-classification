"""Made-up court documents laid out like the Clerk's own forms.

The wording is what the forms print. Every name, number and date is invented.
"""

from __future__ import annotations

import io

from PIL import Image, ImageDraw, ImageFont

CASE = "B 9900001"

# (x in inches, text) per printed row; None is a blank row.
SENTENCING = [
    [(1.0, "THE STATE OF OHIO, HAMILTON COUNTY")],
    [(1.0, "COURT OF COMMON PLEAS")],
    [(1.0, "date: 08/08/2019")],
    [(1.0, "code: GJCC"), (5.8, "ENTERED")],
    [(1.0, "judge: 999"), (5.6, "AUG 12 2019")],
    [(4.5, "Judge: PAT Q EXAMPLE")],
    None,
    [(4.5, f"NO: {CASE}")],
    [(1.0, "STATE OF OHIO"), (4.5, "JUDGMENT ENTRY: SENTENCE")],
    [(1.0, "VS."), (4.5, "TO COMMUNITY CONTROL")],
    [(1.0, "SAMPLE PERSON")],
    None,
    [(1.0, "Defendant was present in open Court with Counsel ALEX MADEUP on the")],
    [(1.0, "8th day of August 2019 for sentence.")],
    [(1.0, "The court informed the defendant that, as the defendant well knew, the defendant had")],
    [(1.0, "pleaded guilty, and had been found guilty of the offense(s) of:")],
    [(1.0, "count 1: THEFT 2913-02A1/ORCN,F5")],
    [(1.0, "count 2: FORGERY 2913-31A3/ORCN,F5,")],
    [(1.0, "DISMISSAL")],
    [(1.0, "on Community Control on condition that defendant comply with the general conditions of")],
    [(1.0, "Community Control established by this Court, and further:")],
    [(1.0, "count 1: COMMUNITY CONTROL: 3 Yrs")],
    [(1.0, "CLASS 'A' PROBATION. THE DEFENDANT IS TO PAY A FINE OF $ 250.00")],
    [(1.0, "AND PAY COURT COSTS THROUGH THE PROBATION DEPARTMENT.")],
    [(1.0, "THE COURT ALSO ADVISED THE DEFENDANT THAT IF HE / SHE")],
    [(1.0, "VIOLATES THE TERMS AND CONDITIONS OF COMMUNITY CONTROL,")],
    [(1.0, "THE COURT WOULD IMPOSE A PRISON TERM OF ELEVEN (11) MONTHS")],
    [(1.0, "IN THE DEPARTMENT OF CORRECTIONS.")],
    [(1.0, "THE DEFENDANT WAS ADVISED OF HIS/HER OBLIGATION TO SUBMIT A")],
    [(1.0, "DNA SPECIMEN IN ACCORDANCE WITH R.C. 2901.07 .")],
    [(1.0, "Page 1"), (6.5, "CMSG331N")],
]

# After a trial: acquitted counts are listed under "found guilty of" as well.
TRIAL = [
    [(1.0, "date: 08/08/2019")],
    [(4.5, f"NO: {CASE}")],
    [(1.0, "STATE OF OHIO"), (4.5, "JUDGMENT ENTRY: SENTENCE:")],
    [(1.0, "VS."), (4.5, "INCARCERATION")],
    [(1.0, "entering a plea of not guilty and after trial by jury, the defendant has been found guilty of")],
    [(1.0, "the offense(s) of:")],
    [(1.0, "count 3: BURGLARY WITH SPECIFICATION #1, #2,")],
    [(1.0, "2911-12A1/ORCN,F2")],
    None,
    [(1.0, "count 1: BURGLARY WITH SPECIFICATION #1, #2,")],
    [(1.0, "2911-12A1/ORCN,F2, JUDGMENT ENTRY OF ACQUITTAL BY JURY")],
    None,
    [(1.0, "count 2: THEFT 2913-02A1/ORCN,F5, JUDGMENT ENTRY OF")],
    [(1.0, "ACQUITTAL BY JURY")],
    [(1.0, "The defendant is sentenced to be imprisoned as follows:")],
    [(1.0, "count 3: CONFINEMENT: 4 Yrs DEPARTMENT OF CORRECTIONS")],
    [(1.0, "THE DEFENDANT IS TO PAY THE COURT COSTS.")],
    [(1.0, "Page 1"), (6.5, "CMSG332N")],
]

INDICTMENT = [
    [(1.0, "THE STATE OF OHIO"), (4.5, f"Case No. {CASE}")],
    [(1.0, "HAMILTON COUNTY, ss:"), (4.5, "INDICTMENT FOR:")],
    [(4.5, "CT1:"), (5.1, "Theft 2913.02(A)(1) [F4]")],
    [(4.5, "CT2:"), (5.1, "Forgery 2913.31(A)(3)")],
    [(5.1, "[F5]")],
    [(1.0, "FIRST COUNT")],
]

TERMINATION = [
    [(5.8, "ENTERED")],
    [(1.0, "THE STATE OF OHIO, HAMILTON COUNTY"), (5.6, "MAR 1 4 2022")],
    [(1.0, "COMMON PLEAS CRIMINAL")],
    [(1.0, "Judge: 999"), (5.5, "Entered")],
    [(5.5, "Date:")],
    [(4.5, f"NO: {CASE}--1")],
    [(1.0, "STATE OF OHIO"), (4.5, "ENTRY:")],
    [(1.0, "VS."), (4.5, "TERMINATING COMMUNITY")],
    [(1.0, "SAMPLE PERSON"), (4.5, "CONTROL")],
    [(1.0, "SAMPLE Q PERSON, the defendant herein, was previously convicted of Count 1:")],
    [(1.0, f"THEFT F5 on Indictment #{CASE}, and subsequent to this")],
    [(1.0, "conviction, the defendant was placed on Community Control for a period of 3 years on")],
    [(1.0, "August 08, 2019. It is ordered, adjudged, and decreed by the")],
    [(1.0, f"Court that the Community Control imposed on Indictment #{CASE} be terminated and")],
    [(1.0, "the defendant's case closed.")],
]


def scan(rows, *, dpi: int = 200) -> bytes:
    """The form as the Clerk serves it: a black-and-white picture in a PDF."""
    image = Image.new("L", (int(8.45 * dpi), int(10.96 * dpi)), 255)
    draw = ImageDraw.Draw(image)
    font = ImageFont.load_default(size=int(dpi * 0.145))
    for index, row in enumerate(rows):
        for x, text in row or ():
            draw.text((x * dpi, (0.7 + index * 0.29) * dpi), text, fill=0, font=font)
    out = io.BytesIO()
    image.convert("1").save(out, format="PDF", resolution=dpi)
    return out.getvalue()


def typed(rows) -> bytes:
    """The same form as a PDF with its own text."""
    parts = ["BT /F1 10 Tf"]
    for index, row in enumerate(rows):
        for x, text in row or ():
            escaped = text.replace("\\", r"\\").replace("(", r"\(").replace(")", r"\)")
            parts.append(f"1 0 0 1 {x * 72} {740 - index * 20} Tm ({escaped}) Tj")
    stream = ("\n".join(parts) + "\nET").encode("latin-1")
    objects = [
        b"<</Type/Catalog/Pages 2 0 R>>",
        b"<</Type/Pages/Kids[3 0 R]/Count 1>>",
        b"<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R"
        b"/Resources<</Font<</F1 5 0 R>>>>>>",
        b"<</Length %d>>stream\n%s\nendstream" % (len(stream), stream),
        b"<</Type/Font/Subtype/Type1/BaseFont/Helvetica"
        b"/Encoding/WinAnsiEncoding>>",
    ]
    body, offsets = b"%PDF-1.4\n", []
    for number, content in enumerate(objects, start=1):
        offsets.append(len(body))
        body += b"%d 0 obj%s\nendobj\n" % (number, content)
    table = b"".join(b"%010d 00000 n \n" % o for o in offsets)
    return (
        body
        + b"xref\n0 6\n0000000000 65535 f \n"
        + table
        + b"trailer<</Size 6/Root 1 0 R>>\nstartxref\n%d\n%%%%EOF" % len(body)
    )
