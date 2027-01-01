package com.ojpc.backend.service;

import com.ojpc.backend.dto.UploadResponse;
import com.ojpc.backend.model.enums.ResultType;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.file.Files;
import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ChsSpreadsheetParserTests {

    private final ChsSpreadsheetParser parser = new ChsSpreadsheetParser();

    @Test
    void acceptsCheckedInBlankChsTemplate() throws Exception {
        try (var input = Files.newInputStream(Path.of("..", "docs", "submission", "templates", "Blank CHS.xlsx"))) {
            UploadResponse result = parser.parse(input);

            assertNull(result.client().fullName());
            assertTrue(result.cases().isEmpty());
            assertTrue(result.warnings().isEmpty(), result.warnings().toString());
        }
    }

    @Test
    void parsesClientAndBothCaseTablesAndGroupsChargeContinuationRows() throws Exception {
        byte[] workbookBytes;
        try (XSSFWorkbook workbook = new XSSFWorkbook();
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            var sheet = workbook.createSheet("CHS");
            Row header = sheet.createRow(2);
            header.createCell(1).setCellValue("Client name:");
            header.createCell(2).setCellValue("Alex Example");
            header.createCell(4).setCellValue("Client DOB:");
            var dob = header.createCell(5);
            dob.setCellValue(36526);
            var dateStyle = workbook.createCellStyle();
            dateStyle.setDataFormat(workbook.createDataFormat().getFormat("m/d/yy"));
            dob.setCellStyle(dateStyle);
            Row aliases = sheet.createRow(3);
            aliases.createCell(1).setCellValue("Aliases:");
            aliases.createCell(2).setCellValue("A. Example; Alex E.");

            Row convictionHeader = sheet.createRow(6);
            setCells(convictionHeader, 1, "Court", "Case number", "Charge", "Degree",
                    "Restitution owed?", "Money owed?", "Conviction Date", "Sentence",
                    "Final Discharge Date", "Judge", "Eligible?", "Notes");
            Row conviction = sheet.createRow(7);
            setCells(conviction, 1, "Hamilton County Municipal Court", "C/25/CRB/123",
                    "Theft", "M1", "No", "No", "1/2/2020", "Fine paid",
                    "1/3/2020", "Judge Example", "Yes, expunge", "Reviewed");
            Row continuation = sheet.createRow(8);
            continuation.createCell(3).setCellValue("Criminal damaging");
            continuation.createCell(4).setCellValue("M2");

            Row nonConvictionHeader = sheet.createRow(11);
            setCells(nonConvictionHeader, 1, "Court", "Case number", "Charge", "Degree",
                    "Dismissed? Ignored? Etc.", "Date of decision", "Judge", "Eligible?", "Notes");
            Row nonConviction = sheet.createRow(12);
            setCells(nonConviction, 1, "Hamilton County Municipal Court", "C/24/CRB/456",
                    "Trespass", "M4", "Dismissed", "2/3/2021", "Judge Sample",
                    "No, traffic case", "Cannot expunge");

            workbook.write(output);
            workbookBytes = output.toByteArray();
        }

        UploadResponse result = parser.parse(new ByteArrayInputStream(workbookBytes));

        assertEquals("Alex Example", result.client().fullName());
        assertEquals("2000-01-01", result.client().dateOfBirth());
        assertEquals(2, result.client().aliases().size());
        assertEquals(2, result.cases().size());
        assertEquals(ResultType.CONVICTION, result.cases().get(0).resultType());
        assertEquals(2, result.cases().get(0).charges().size());
        assertEquals("1/2/2020", result.cases().get(0).convictionDate());
        assertTrue(result.cases().get(0).eligible());
        assertEquals(ResultType.NON_CONVICTION, result.cases().get(1).resultType());
        assertFalse(result.cases().get(1).eligible());
    }

    @Test
    void leavesEligibilityUnknownWhenSpreadsheetDoesNotStateYesOrNo() throws Exception {
        byte[] workbookBytes;
        try (XSSFWorkbook workbook = new XSSFWorkbook();
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            var sheet = workbook.createSheet("CHS");
            Row header = sheet.createRow(0);
            setCells(header, 1, "Court", "Case number", "Charge", "Degree",
                    "Restitution owed?", "Money owed?", "Conviction Date", "Sentence",
                    "Final Discharge Date", "Judge", "Eligible?", "Notes");
            Row caseRow = sheet.createRow(1);
            setCells(caseRow, 1, "Court", "123", "Charge", "M1", "", "", "", "",
                    "", "", "Pending review", "");
            workbook.write(output);
            workbookBytes = output.toByteArray();
        }

        UploadResponse result = parser.parse(new ByteArrayInputStream(workbookBytes));

        assertNull(result.cases().get(0).eligible());
        assertEquals("Pending review", result.cases().get(0).eligibility());
    }

    // --- Client header, as the Processing export writes it ---------------
    //
    // The export puts the label in column A and the value in column C, with a
    // spacer column between. Reading only the adjacent cell returned null for
    // every client field, which is most of what the court forms need.

    @Test
    void readsClientHeaderFromTheProcessingExportLayout() throws Exception {
        byte[] workbookBytes;
        try (XSSFWorkbook workbook = new XSSFWorkbook();
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            var sheet = workbook.createSheet("CHS");
            Row header = sheet.createRow(0);
            header.createCell(0).setCellValue("Name");
            header.createCell(2).setCellValue("Dana Example");
            header.createCell(4).setCellValue("DOB");
            header.createCell(6).setCellValue("Compiled by");
            header.createCell(7).setCellValue("A Reviewer");
            Row aliases = sheet.createRow(1);
            aliases.createCell(0).setCellValue("Aliases");
            aliases.createCell(2).setCellValue("D. Example; Dana E.");

            Row table = sheet.createRow(3);
            setCells(table, 1, "Court", "Case number", "Charge", "Degree",
                    "Dismissed? Ignored? Etc.", "Date of decision", "Judge",
                    "Eligible", "Notes");
            Row caseRow = sheet.createRow(4);
            setCells(caseRow, 1, "Common Pleas Criminal", "B 123", "Theft", "M1",
                    "dismissed", "2024-01-02", "Judge Example", "Not evaluated", "");
            workbook.write(output);
            workbookBytes = output.toByteArray();
        }

        UploadResponse result = parser.parse(new ByteArrayInputStream(workbookBytes));

        assertEquals("Dana Example", result.client().fullName());
        assertEquals(2, result.client().aliases().size());
        // The export left DOB blank, and "Compiled by" sits to its right. The
        // scan must stop at that label rather than report it as the date.
        assertNull(result.client().dateOfBirth());
    }

    @Test
    void doesNotReadTheNextLabelAsAClientValue() throws Exception {
        byte[] workbookBytes;
        try (XSSFWorkbook workbook = new XSSFWorkbook();
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            var sheet = workbook.createSheet("CHS");
            // The blank template's layout: label, empty cells, next label.
            Row header = sheet.createRow(0);
            header.createCell(0).setCellValue("Client name:");
            header.createCell(3).setCellValue("Client DOB:");
            header.createCell(5).setCellValue("Compiler name:");

            Row table = sheet.createRow(2);
            setCells(table, 1, "Court", "Case number", "Charge", "Degree",
                    "Dismissed? Ignored? Etc.", "Date of decision", "Judge",
                    "Eligible", "Notes");
            Row caseRow = sheet.createRow(3);
            setCells(caseRow, 1, "Court", "123", "Charge", "M1", "dismissed",
                    "2024-01-02", "Judge", "Not evaluated", "");
            workbook.write(output);
            workbookBytes = output.toByteArray();
        }

        UploadResponse result = parser.parse(new ByteArrayInputStream(workbookBytes));

        assertNull(result.client().fullName());
        assertNull(result.client().dateOfBirth());
    }

    // --- Combined remedy verdicts ----------------------------------------
    //
    // The export writes both remedies into one cell. These used to be coerced
    // to eligible wholesale, because the cell begins with "Seal:".

    @Test
    void treatsAStatutoryBarAsNotEligible() throws Exception {
        UploadResponse result = parseWithEligibility(
                "Seal: Statutory bar [R.C. 2953.32(A)(1)(a)] "
                        + "| Expunge: Statutory bar [R.C. 2953.32(A)(1)(a)]");

        assertFalse(result.cases().get(0).eligible());
    }

    @Test
    void treatsANotYetEligibleWaitingPeriodAsNotEligible() throws Exception {
        UploadResponse result = parseWithEligibility(
                "Seal: Not yet eligible [R.C. 2953.32(B)(1)] "
                        + "| Expunge: Not yet eligible [R.C. 2953.32(B)(1)]");

        assertFalse(result.cases().get(0).eligible());
    }

    @Test
    void leavesReviewRequiredUnknown() throws Exception {
        UploadResponse result = parseWithEligibility(
                "Seal: Review required [R.C. 2953.32; cf. R.C. 2953.33] "
                        + "| Expunge: Review required [R.C. 2953.32; cf. R.C. 2953.33]");

        assertNull(result.cases().get(0).eligible());
    }

    @Test
    void treatsNoStatutoryBarAsEligible() throws Exception {
        UploadResponse result = parseWithEligibility(
                "Seal: No statutory bar [R.C. 2953.32] "
                        + "| Expunge: No statutory bar [R.C. 2953.34]");

        assertTrue(result.cases().get(0).eligible());
    }

    @Test
    void treatsLikelyEligibleAsEligible() throws Exception {
        UploadResponse result = parseWithEligibility(
                "Seal: Likely eligible [R.C. 2953.33(B)(4)] "
                        + "| Expunge: Statutory bar [R.C. 2953.33(C)(1)(f)]");

        assertTrue(result.cases().get(0).eligible());
    }

    @Test
    void treatsOneAvailableRemedyAsEligible() throws Exception {
        // Sealing and expungement are alternatives: one open route is enough.
        UploadResponse result = parseWithEligibility(
                "Seal: No statutory bar [R.C. 2953.32] "
                        + "| Expunge: Statutory bar [R.C. 2953.34]");

        assertTrue(result.cases().get(0).eligible());
    }

    @Test
    void leavesABarredRemedyUnknownWhenTheOtherWasNotEvaluated() throws Exception {
        UploadResponse result = parseWithEligibility(
                "Seal: Statutory bar [R.C. 2953.32] | Expunge: Review required");

        assertNull(result.cases().get(0).eligible());
    }

    @Test
    void stillReadsHandFilledYesAndNo() throws Exception {
        assertTrue(parseWithEligibility("Yes, expunge").cases().get(0).eligible());
        assertFalse(parseWithEligibility("No, traffic case").cases().get(0).eligible());
        assertNull(parseWithEligibility("Not evaluated").cases().get(0).eligible());
    }

    @Test
    void readsABareRemedyNameAsEligible() throws Exception {
        assertTrue(parseWithEligibility("Seal").cases().get(0).eligible());
        assertTrue(parseWithEligibility("Expunge").cases().get(0).eligible());
        assertFalse(parseWithEligibility("Seal - statutory bar").cases().get(0).eligible());
        assertNull(parseWithEligibility("Seal? Check with attorney").cases().get(0).eligible());
    }

    /** One non-conviction row carrying the given eligibility cell. */
    private UploadResponse parseWithEligibility(String eligibility) throws Exception {
        byte[] workbookBytes;
        try (XSSFWorkbook workbook = new XSSFWorkbook();
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            var sheet = workbook.createSheet("CHS");
            Row header = sheet.createRow(0);
            header.createCell(0).setCellValue("Name");
            header.createCell(2).setCellValue("Dana Example");
            Row table = sheet.createRow(2);
            setCells(table, 1, "Court", "Case number", "Charge", "Degree",
                    "Dismissed? Ignored? Etc.", "Date of decision", "Judge",
                    "Eligible", "Notes");
            Row caseRow = sheet.createRow(3);
            setCells(caseRow, 1, "Common Pleas Criminal", "B 123", "Robbery", "",
                    "dismissed", "2024-01-02", "Judge Example", eligibility, "");
            workbook.write(output);
            workbookBytes = output.toByteArray();
        }
        return parser.parse(new ByteArrayInputStream(workbookBytes));
    }

    private void setCells(Row row, int startColumn, String... values) {
        for (int index = 0; index < values.length; index++) {
            row.createCell(startColumn + index).setCellValue(values[index]);
        }
    }
}
