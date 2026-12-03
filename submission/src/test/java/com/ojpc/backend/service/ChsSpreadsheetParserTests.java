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

    private void setCells(Row row, int startColumn, String... values) {
        for (int index = 0; index < values.length; index++) {
            row.createCell(startColumn + index).setCellValue(values[index]);
        }
    }
}
