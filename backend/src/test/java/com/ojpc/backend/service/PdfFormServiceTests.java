package com.ojpc.backend.service;

import com.ojpc.backend.model.enums.CourtDivision;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.contentstream.operator.Operator;
import org.apache.pdfbox.cos.COSName;
import org.apache.pdfbox.cos.COSNumber;
import org.apache.pdfbox.pdfparser.PDFStreamParser;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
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
                            float printedWidth = font.getStringWidth(entry.getValue()) * points / 1000;
                            assertTrue(printedWidth <= widget.getRectangle().getWidth() - 2,
                                    entry.getKey() + " appearance clips the printed value");
                            if (values == longValues) {
                                assertTrue(points > 0 && points < 12, entry.getKey());
                            } else {
                                assertEquals(12, points, entry.getKey());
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
