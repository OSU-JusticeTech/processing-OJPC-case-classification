package com.ojpc.backend.service;

import com.ojpc.backend.model.enums.CourtDivision;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.contentstream.operator.Operator;
import org.apache.pdfbox.cos.COSArray;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSNumber;
import org.apache.pdfbox.cos.COSString;
import org.apache.pdfbox.pdfparser.PDFStreamParser;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.font.PDFont;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAnnotationWidget;
import org.apache.pdfbox.pdmodel.interactive.annotation.PDAppearanceStream;
import org.apache.pdfbox.pdmodel.interactive.form.PDCheckBox;
import org.apache.pdfbox.pdmodel.interactive.form.PDTextField;
import org.apache.pdfbox.text.PDFTextStripper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.core.io.ClassPathResource;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static com.ojpc.backend.model.enums.CourtDivision.HAMILTON_COUNTY_COMMON_PLEAS_COURT_CRIMINAL_DIVISION;
import static com.ojpc.backend.model.enums.CourtDivision.HAMILTON_COUNTY_MUNICIPAL_COURT_CRIMINAL_DIVISION;
import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class PdfFormServiceTests {

    private static final float TWELVE_POINT_BOX_HEIGHT = 16f;
    private static final float POSITION_TOLERANCE = 0.01f;

    private final PdfFormService service = new PdfFormService();
    private final CourtFormDemoService demo = new CourtFormDemoService(service);

    @ParameterizedTest
    @EnumSource(CourtDivision.class)
    void fillsBothOriginalTemplatesAndSavesPrintableAppearances(CourtDivision court) throws Exception {
        try (PDDocument document = Loader.loadPDF(demo.generate(court))) {
            var form = document.getDocumentCatalog().getAcroForm();
            assertEquals(1, document.getNumberOfPages());
            assertFalse(form.getNeedAppearances());
            int expectedFields = isCommonPleas(court) ? 36 : 31;
            assertEquals(expectedFields, form.getFields().size());

            for (var entry : demo.fieldValues(court).entrySet()) {
                var field = form.getField(entry.getKey());
                assertEquals(entry.getValue(), field.getValueAsString(), entry.getKey());
                for (var widget : field.getWidgets()) {
                    assertNotNull(widget.getNormalAppearanceStream(), entry.getKey());
                }
            }

            String[] applicationFields = isCommonPleas(court)
                    ? new String[]{"Check Box1", "Check Box2"}
                    : new String[]{
                            "Application to expunge a record of conviction or bail forfeiture pursuant to RC295332",
                            "Application to seal a record of conviction or bail forfeiture pursuant to RC295332",
                            "Application to expunge a record of nonconviction dismissalacquittal pursuant to RC295333",
                            "Application to seal a record of nonconviction dismissalacquittal pursuant to RC295333"};
            int checked = 0;
            for (String name : applicationFields) {
                if (((PDCheckBox) form.getField(name)).isChecked()) checked++;
            }
            assertEquals(1, checked);
            if (isCommonPleas(court)) {
                assertTrue(((PDCheckBox) form.getField("Check Box1")).isChecked());
                assertTrue(((PDCheckBox) form.getField("checkConviction")).isChecked());
                for (String name : new String[]{"applicable sealing or expungement requirements under RC Chapter 2953 are met",
                        "Date", "Signature of Applicant", "Supreme Court", "Attorneys Address", "Phone Number"}) {
                    assertTrue(form.getField(name).getValueAsString().isEmpty(), name);
                }
            } else {
                assertTrue(((PDCheckBox) form.getField(applicationFields[1])).isChecked());
                assertEquals("06/15/2020", form.getField("Date of conviction_2").getValueAsString());
                for (String name : new String[]{"Date of conviction", "Date of dismissalacquittal",
                        "Date of dismissalacquittal_2", "DATE", "Signature1_es_:signer:signature",
                        "For Office Only Control Number"}) {
                    assertTrue(form.getField(name).getValueAsString().isEmpty(), name);
                }
            }

            // Flatten a test-only copy to check actual appearance content, beyond stored values.
            form.flatten();
            String visibleText = new PDFTextStripper().getText(document);
            assertTrue(visibleText.contains("Alex Example"));
            assertTrue(visibleText.contains("000-00-0000"));
            assertTrue(visibleText.contains("06/15/2020"));
        }
    }

    @ParameterizedTest
    @EnumSource(CourtDivision.class)
    void documentsEveryFieldInEachTemplate(CourtDivision court) throws Exception {
        String inventory = Files.readString(Path.of("..", "docs", "submission", "PDF_FIELDS.md"));
        String section = isCommonPleas(court)
                ? inventory.split("## Common Pleas: all 36 fields")[1].split("### Common Pleas template defects")[0]
                : inventory.split("## Municipal Court: all 31 fields")[1].split("## Shared fill service")[0];
        try (var input = template(court); PDDocument document = Loader.loadPDF(input.readAllBytes())) {
            for (var field : document.getDocumentCatalog().getAcroForm().getFieldTree()) {
                assertTrue(section.contains("| `" + field.getFullyQualifiedName() + "` |"),
                        "Missing field documentation: " + field.getFullyQualifiedName());
            }
        }
    }

    @Test
    void fitsLongCommonPleasTextInPrintedAppearancesAndPreservesShortTextSizing() throws Exception {
        var court = HAMILTON_COUNTY_COMMON_PLEAS_COURT_CRIMINAL_DIVISION;
        var longValues = Map.of(
                "Address", "12345 North Montgomery Road Apt 204",
                "Text3", "Alexandra Example; Alexandra Longlastname",
                "Employment", "Greater Cincinnati Example Community Services");
        var shortValues = Map.of("Address", "123 Elm St", "Text3", "Alex", "Employment", "Example Co.");

        for (var values : List.of(longValues, shortValues)) {
            byte[] filled;
            try (var input = template(court)) {
                filled = service.fill(input, values);
            }
            try (PDDocument document = Loader.loadPDF(filled)) {
                var form = document.getDocumentCatalog().getAcroForm();
                for (var entry : values.entrySet()) {
                    var field = form.getField(entry.getKey());
                    assertEquals(entry.getValue(), field.getValueAsString());
                    var widget = field.getWidgets().getFirst();
                    var appearance = widget.getNormalAppearanceStream();
                    var tokens = new PDFStreamParser(appearance).parse();
                    boolean foundFont = false;
                    for (int i = 2; i < tokens.size(); i++) {
                        if (tokens.get(i) instanceof Operator operator && "Tf".equals(operator.getName())) {
                            foundFont = true;
                            var font = appearance.getResources().getFont((COSName) tokens.get(i - 2));
                            float points = ((COSNumber) tokens.get(i - 1)).floatValue();
                            float printedWidth = font.getStringWidth(entry.getValue()) * points / PdfFormService.FONT_UNITS_PER_EM;
                            assertTrue(printedWidth <= widget.getRectangle().getWidth() - 2,
                                    entry.getKey() + " appearance clips the printed value");
                            if (values == longValues) {
                                assertTrue(points > 0 && points < PdfFormService.DEFAULT_FONT_SIZE, entry.getKey());
                            } else {
                                assertEquals(PdfFormService.DEFAULT_FONT_SIZE, points, entry.getKey());
                            }
                        }
                    }
                    assertTrue(foundFont, entry.getKey() + " must have a printable font selection");
                }
                form.flatten();
                String visibleText = new PDFTextStripper().getText(document);
                for (String value : values.values()) {
                    assertTrue(visibleText.contains(value), value);
                }
            }
        }
    }

    @ParameterizedTest
    @EnumSource(CourtDivision.class)
    void printsShortValuesAtTwelvePointAndNeverLarger(CourtDivision court) throws Exception {
        var values = new HashMap<String, String>();
        try (var input = template(court); PDDocument document = Loader.loadPDF(input.readAllBytes())) {
            for (var field : document.getDocumentCatalog().getAcroForm().getFieldTree()) {
                if (field instanceof PDTextField) {
                    values.put(field.getFullyQualifiedName(), "Alex");
                }
            }
        }
        try (PDDocument document = Loader.loadPDF(fill(court, values))) {
            var form = document.getDocumentCatalog().getAcroForm();
            for (String name : values.keySet()) {
                var field = (PDTextField) form.getField(name);
                for (var widget : field.getWidgets()) {
                    var lines = assertPrintedInsideBox(name, widget, "Alex");
                    float size = lines.getFirst().size();
                    assertTrue(size <= PdfFormService.DEFAULT_FONT_SIZE, name + " printed at " + size + "pt");
                    if (widget.getRectangle().getHeight() >= TWELVE_POINT_BOX_HEIGHT) {
                        assertEquals(PdfFormService.DEFAULT_FONT_SIZE, size, name);
                    }
                }
            }
        }
    }

    @Test
    void capsTemplateAutoSizedFieldsAtTwelvePoint() throws Exception {
        // Auto-sized in the templates; PDFBox used to print these above 12pt (CASE NO at ~17pt).
        assertEquals(PdfFormService.DEFAULT_FONT_SIZE, printedSize(HAMILTON_COUNTY_MUNICIPAL_COURT_CRIMINAL_DIVISION, "CASE NO", "C-24-CRB-1"));
        assertEquals(PdfFormService.DEFAULT_FONT_SIZE, printedSize(HAMILTON_COUNTY_COMMON_PLEAS_COURT_CRIMINAL_DIVISION,
                "If moving before hearing date please note new address", "123 Elm St"));
        assertEquals(PdfFormService.DEFAULT_FONT_SIZE, printedSize(HAMILTON_COUNTY_COMMON_PLEAS_COURT_CRIMINAL_DIVISION, "fill_12", "Theft"));
    }

    @Test
    void shrinksMultiLineFieldsUntilEveryLineFits() throws Exception {
        // Short lines pass a longest-line width check, but together run past the bottom of the box.
        String name = "List anyall cities in which you have lived since the age of 18 including locations of colleges "
                + "schools military assignments employment locations etc";
        var cities = List.of("Cincinnati, OH", "Columbus, OH", "Dayton, OH", "Fort Knox, KY",
                "Covington, KY", "Norwood, OH", "Mason, OH", "Hamilton, OH");
        String value = String.join("\n", cities);
        try (PDDocument document = Loader.loadPDF(fill(HAMILTON_COUNTY_COMMON_PLEAS_COURT_CRIMINAL_DIVISION,
                Map.of(name, value)))) {
            var widget = document.getDocumentCatalog().getAcroForm().getField(name).getWidgets().getFirst();
            var lines = assertPrintedInsideBox(name, widget, value);
            assertEquals(cities.size(), lineCount(lines));
            assertTrue(lines.getFirst().size() < PdfFormService.DEFAULT_FONT_SIZE);
        }
    }

    @Test
    void wrapsSingleLineTextRatherThanShrinkingBelowEightPoint() throws Exception {
        String name = "If moving before hearing date please note new address";
        String value = "12345 North Montgomery Road Apt 204 (moving to: 9876 Springfield Pike Unit 12, Cincinnati, OH 45215)";
        try (PDDocument document = Loader.loadPDF(fill(HAMILTON_COUNTY_COMMON_PLEAS_COURT_CRIMINAL_DIVISION,
                Map.of(name, value)))) {
            var field = (PDTextField) document.getDocumentCatalog().getAcroForm().getField(name);
            assertTrue(field.isMultiline(), "long single-line text should wrap");
            var lines = assertPrintedInsideBox(name, field.getWidgets().getFirst(), value);
            assertTrue(lineCount(lines) > 1);
            assertTrue(lines.getFirst().size() >= PdfFormService.MIN_READABLE_FONT_SIZE, "wrapped at " + lines.getFirst().size() + "pt");
        }
    }

    @ParameterizedTest
    @EnumSource(CourtDivision.class)
    void fitsMaxLengthValuesInEveryFilledFieldWithoutClipping(CourtDivision court) throws Exception {
        var values = isCommonPleas(court) ? COMMON_PLEAS_MAX_VALUES : MUNICIPAL_MAX_VALUES;
        try (PDDocument document = Loader.loadPDF(fill(court, values))) {
            var form = document.getDocumentCatalog().getAcroForm();
            for (var entry : values.entrySet()) {
                for (var widget : form.getField(entry.getKey()).getWidgets()) {
                    for (var line : assertPrintedInsideBox(entry.getKey(), widget, entry.getValue())) {
                        assertTrue(line.size() <= PdfFormService.DEFAULT_FONT_SIZE, entry.getKey());
                    }
                }
            }
        }
    }

    // Realistic long values for every field the court services fill.
    private static final String NAME = "Alexandra Bartholomew-Montgomery";
    private static final String MOVING = "12345 North Montgomery Road Apt 204 (moving to: 9876 Springfield Pike Unit 12, "
            + "Cincinnati, OH 45215)";
    private static final String CITIES = "Cincinnati, OH; Columbus, OH (Ohio State University); Dayton, OH; "
            + "Fort Knox, KY (U.S. Army); Covington, KY; Norwood, OH; North College Hill, OH";
    private static final String CHARGES = "Possession of a Controlled Substance; Theft; Receiving Stolen Property; "
            + "Criminal Trespass";
    private static final String EMPLOYER = "Greater Cincinnati Example Community Services";

    private static final Map<String, String> COMMON_PLEAS_MAX_VALUES = Map.ofEntries(
            Map.entry("v", NAME),
            Map.entry("Judge", "Hon. " + NAME),
            Map.entry("CaseNumbers", "B-2400000-A"),
            Map.entry("Full Name", NAME),
            Map.entry("Text3", "Alex Montgomery; Alexandra Bartholomew; Sandy Montgomery-Example"),
            Map.entry("Address", "12345 North Montgomery Road Apt 204"),
            Map.entry("City", "North College Hill"),
            Map.entry("State", "OH"),
            Map.entry("ZIP", "45239-1234"),
            Map.entry("If moving before hearing date please note new address", MOVING),
            Map.entry("Date of Birth", "12/31/1989"),
            Map.entry("Social Security", "000-00-0000"),
            Map.entry("Phone", "(513) 555-0142"),
            Map.entry("Email Address", "alexandra.bartholomew.montgomery@example.com"),
            Map.entry("List anyall cities in which you have lived since the age of 18 including locations of colleges "
                    + "schools military assignments employment locations etc", CITIES),
            Map.entry("Employment", EMPLOYER),
            Map.entry("Current Place of Employment If not employed current sources of income",
                    EMPLOYER + ", warehouse associate since 2022"),
            Map.entry("Case NumberRow1", "B-2400000-A"),
            Map.entry("fill_11", "12/31/2024"),
            Map.entry("fill_12", CHARGES),
            Map.entry("fill_3", "Professional licensing application and housing voucher renewal"));

    private static final Map<String, String> MUNICIPAL_MAX_VALUES = Map.ofEntries(
            Map.entry("CASE NO", "C-24-CRB-000000"),
            Map.entry("JUDGE", "Hon. " + NAME),
            Map.entry("undefined", NAME),
            Map.entry("Date of conviction_2", "12/31/2024"),
            Map.entry("Charges", CHARGES),
            Map.entry("Address if moving before hearing date please note new address", MOVING),
            Map.entry("City", "North College Hill"),
            Map.entry("State", "OH"),
            Map.entry("Zip", "45239-1234"),
            Map.entry("Phone", "(513) 555-0142"),
            Map.entry("DOB", "12/31/1989"),
            Map.entry("Social security number", "000-00-0000"),
            Map.entry("List any aliases maiden name andor legal name changes since the age of 18 1", "Alex Montgomery"),
            Map.entry("List any aliases maiden name andor legal name changes since the age of 18 2",
                    "Alexandra Bartholomew; Sandy Montgomery-Example"),
            Map.entry("assignments employment locations etc", CITIES),
            Map.entry("Current place of employment", EMPLOYER),
            Map.entry("If not employed current sources of income", "Disability benefits and part-time catering work"));

    /** One Tj; PDFBox shows each word of a wrapped line separately. */
    private record PrintedLine(String text, float x, float baseline, float size, PDFont font) {
    }

    private static long lineCount(List<PrintedLine> printed) {
        return printed.stream().map(PrintedLine::baseline).distinct().count();
    }

    private byte[] fill(CourtDivision court, Map<String, String> values) throws Exception {
        try (var input = template(court)) {
            return service.fill(input, values);
        }
    }

    private float printedSize(CourtDivision court, String name, String value) throws Exception {
        try (PDDocument document = Loader.loadPDF(fill(court, Map.of(name, value)))) {
            var widget = document.getDocumentCatalog().getAcroForm().getField(name).getWidgets().getFirst();
            return assertPrintedInsideBox(name, widget, value).getFirst().size();
        }
    }

    /** Checks every printed line sits inside the clip area and the whole value is printed. */
    private static List<PrintedLine> assertPrintedInsideBox(String name, PDAnnotationWidget widget, String value)
            throws Exception {
        var appearance = widget.getNormalAppearanceStream();
        assertNotNull(appearance, name);
        var lines = printedLines(appearance);
        assertFalse(lines.isEmpty(), name + " printed nothing");

        var border = widget.getBorderStyle();
        float padding = Math.max(PdfFormService.MIN_PADDING, border == null ? 0 : border.getWidth());
        var box = appearance.getBBox();
        float left = box.getLowerLeftX() + padding;
        float right = box.getUpperRightX() - padding;
        float bottom = box.getLowerLeftY() + padding;
        float top = box.getUpperRightY() - padding;
        float tolerance = POSITION_TOLERANCE;

        var printed = new StringBuilder();
        for (var line : lines) {
            var descriptor = line.font().getFontDescriptor();
            float ascent = descriptor.getCapHeight() / PdfFormService.FONT_UNITS_PER_EM * line.size();
            float descent = -descriptor.getDescent() / PdfFormService.FONT_UNITS_PER_EM * line.size();
            float width = line.font().getStringWidth(line.text().stripTrailing()) / PdfFormService.FONT_UNITS_PER_EM * line.size();
            String where = name + " line '" + line.text() + "' at " + line.size() + "pt";
            assertTrue(line.x() >= left - tolerance, where + " starts left of the box");
            assertTrue(line.x() + width <= right + tolerance, where + " runs past the right edge");
            assertTrue(line.baseline() + ascent <= top + tolerance, where + " is cut off at the top");
            assertTrue(line.baseline() - descent >= bottom - tolerance, where + " is cut off at the bottom");
            printed.append(line.text());
        }
        assertEquals(value.replaceAll("\\s+", ""), printed.toString().replaceAll("\\s+", ""),
                name + " did not print the whole value");
        return lines;
    }

    private static List<PrintedLine> printedLines(PDAppearanceStream appearance) throws Exception {
        var lines = new ArrayList<PrintedLine>();
        var operands = new ArrayList<Object>();
        PDFont font = null;
        float size = 0;
        float x = 0;
        float y = 0;
        float leading = 0;
        for (Object token : new PDFStreamParser(appearance).parse()) {
            if (!(token instanceof Operator operator)) {
                operands.add(token);
                continue;
            }
            switch (operator.getName()) {
                case "BT" -> {
                    x = 0;
                    y = 0;
                }
                case "Tf" -> {
                    font = appearance.getResources().getFont((COSName) operands.get(0));
                    size = ((COSNumber) operands.get(1)).floatValue();
                }
                case "TL" -> leading = ((COSNumber) operands.get(0)).floatValue();
                case "Td", "TD" -> {
                    x += ((COSNumber) operands.get(0)).floatValue();
                    y += ((COSNumber) operands.get(1)).floatValue();
                    if ("TD".equals(operator.getName())) {
                        leading = -((COSNumber) operands.get(1)).floatValue();
                    }
                }
                case "Tm" -> {
                    x = ((COSNumber) operands.get(4)).floatValue();
                    y = ((COSNumber) operands.get(5)).floatValue();
                }
                case "T*" -> y -= leading;
                case "Tj", "'" -> {
                    if ("'".equals(operator.getName())) {
                        y -= leading;
                    }
                    lines.add(new PrintedLine(decode(font, (COSString) operands.getLast()), x, y, size, font));
                }
                case "TJ" -> {
                    var text = new StringBuilder();
                    for (var item : (COSArray) operands.getLast()) {
                        if (item instanceof COSString string) {
                            text.append(decode(font, string));
                        }
                    }
                    lines.add(new PrintedLine(text.toString(), x, y, size, font));
                }
                default -> {
                }
            }
            operands.clear();
        }
        return lines;
    }

    private static String decode(PDFont font, COSString string) throws Exception {
        var text = new StringBuilder();
        for (byte code : string.getBytes()) {
            text.append(font.toUnicode(code & 0xff));
        }
        return text.toString();
    }

    @Test
    void preservesOmittedValuesAndCanClearTextAndCheckboxesWithoutMutatingTemplate() throws Exception {
        var court = HAMILTON_COUNTY_COMMON_PLEAS_COURT_CRIMINAL_DIVISION;
        byte[] original;
        try (var input = template(court)) {
            original = input.readAllBytes();
        }
        byte[] first = service.fill(new ByteArrayInputStream(original), Map.of(
                "Full Name", "First Example", "Text3", "Alias Example", "Check Box1", "Yes"));
        byte[] second = service.fill(new ByteArrayInputStream(first), Map.of(
                "Full Name", "", "Check Box1", "Off"));
        try (PDDocument document = Loader.loadPDF(second)) {
            var form = document.getDocumentCatalog().getAcroForm();
            assertEquals("", form.getField("Full Name").getValueAsString());
            assertEquals("Alias Example", form.getField("Text3").getValueAsString());
            assertFalse(((PDCheckBox) form.getField("Check Box1")).isChecked());
        }
        try (PDDocument document = Loader.loadPDF(original)) {
            assertEquals("", document.getDocumentCatalog().getAcroForm().getField("Full Name").getValueAsString());
        }
        try (var input = template(court)) {
            assertArrayEquals(original, input.readAllBytes());
        }
    }

    @Test
    void rejectsUnknownNamesAndDigitalSignatureFields() throws Exception {
        var court = HAMILTON_COUNTY_COMMON_PLEAS_COURT_CRIMINAL_DIVISION;
        for (String name : new String[]{"missing-field", "Signature of Applicant"}) {
            try (var input = template(court)) {
                var exception = assertThrows(IllegalArgumentException.class,
                        () -> service.fill(input, Map.of(name, "Example")));
                assertTrue(exception.getMessage().contains(name));
            }
        }
    }

    @ParameterizedTest
    @EnumSource(CourtDivision.class)
    void rejectsWrongCheckboxExportValues(CourtDivision court) throws Exception {
        String name = isCommonPleas(court) ? "Check Box1"
                : "Application to seal a record of conviction or bail forfeiture pursuant to RC295332";
        String wrongValue = isCommonPleas(court) ? "On" : "Yes";
        try (var input = template(court)) {
            assertThrows(IllegalArgumentException.class, () -> service.fill(input, Map.of(name, wrongValue)));
        }
    }

    @Test
    void rejectsNullMapEntries() throws Exception {
        Map<String, String> values = new HashMap<>();
        values.put("Full Name", null);
        try (var input = template(HAMILTON_COUNTY_COMMON_PLEAS_COURT_CRIMINAL_DIVISION)) {
            assertThrows(IllegalArgumentException.class, () -> service.fill(input, values));
        }
        values.clear();
        values.put(null, "Example");
        try (var input = template(HAMILTON_COUNTY_COMMON_PLEAS_COURT_CRIMINAL_DIVISION)) {
            assertThrows(IllegalArgumentException.class, () -> service.fill(input, values));
        }
    }

    @Test
    void rejectsPdfsWithoutForms() throws Exception {
        try (PDDocument document = new PDDocument(); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            document.addPage(new PDPage());
            document.save(output);
            assertThrows(IllegalArgumentException.class,
                    () -> service.fill(new ByteArrayInputStream(output.toByteArray()), Map.of()));
        }
    }

    @Test
    void rejectsReadOnlyFieldsAndDeclaredLengthViolations() throws Exception {
        byte[] readOnly;
        byte[] lengthLimited;
        try (var input = template(HAMILTON_COUNTY_MUNICIPAL_COURT_CRIMINAL_DIVISION);
             PDDocument document = Loader.loadPDF(input.readAllBytes());
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            var field = (PDTextField)
                    document.getDocumentCatalog().getAcroForm().getField("undefined");
            field.setReadOnly(true);
            document.save(output);
            readOnly = output.toByteArray();
            field.setReadOnly(false);
            field.setMaxLen(2);
            output.reset();
            document.save(output);
            lengthLimited = output.toByteArray();
        }
        assertThrows(IllegalArgumentException.class,
                () -> service.fill(new ByteArrayInputStream(readOnly), Map.of("undefined", "Alex Example")));
        assertThrows(IllegalArgumentException.class,
                () -> service.fill(new ByteArrayInputStream(lengthLimited), Map.of("undefined", "Alex Example")));
    }

    private InputStream template(CourtDivision court) throws Exception {
        return new ClassPathResource(demo.templatePath(court)).getInputStream();
    }

    private boolean isCommonPleas(CourtDivision court) {
        return court == HAMILTON_COUNTY_COMMON_PLEAS_COURT_CRIMINAL_DIVISION;
    }
}
