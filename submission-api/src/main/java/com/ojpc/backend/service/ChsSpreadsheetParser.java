package com.ojpc.backend.service;

import com.ojpc.backend.dto.UploadResponse;
import com.ojpc.backend.dto.UploadResponse.ParsedCase;
import com.ojpc.backend.model.enums.ResultType;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.DateUtil;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.ss.usermodel.WorkbookFactory;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

@Service
public class ChsSpreadsheetParser {

    private static final String COURT = "court";
    private static final String CASE_NUMBER = "case number";
    private final DataFormatter formatter = new DataFormatter(Locale.US);

    public UploadResponse parse(InputStream input) throws IOException {
        try (Workbook workbook = WorkbookFactory.create(input)) {
            UploadResponse.Client client = null;
            List<ParsedCase> cases = new ArrayList<>();
            List<String> warnings = new ArrayList<>();
            for (Sheet sheet : workbook) {
                UploadResponse response = parseSheet(sheet);
                if (response == null) {
                    continue;
                }
                if (client == null || isEmpty(client.fullName(), client.dateOfBirth())) {
                    client = response.client();
                }
                cases.addAll(response.cases());
                warnings.addAll(response.warnings());
            }
            if (client == null) {
                throw new IllegalArgumentException("No CHS case tables were found in the workbook.");
            }
            return new UploadResponse(client, List.copyOf(cases), List.copyOf(warnings));
        }
    }

    private UploadResponse parseSheet(Sheet sheet) {
        Header header = null;
        List<ParsedCase> cases = new ArrayList<>();
        List<String> warnings = new ArrayList<>();

        for (int rowIndex = 0; rowIndex <= sheet.getLastRowNum(); rowIndex++) {
            Row row = sheet.getRow(rowIndex);
            if (row == null) {
                continue;
            }
            Header candidate = findHeader(row);
            if (candidate != null) {
                if (header == null) {
                    header = candidate;
                } else if (candidate.resultType != header.resultType) {
                    header = candidate;
                }
                continue;
            }
            if (header == null || rowIndex <= header.rowIndex) {
                continue;
            }

            ParsedCase parsedCase = readCaseRow(row, header);
            if (parsedCase == null) {
                continue;
            }
            if (parsedCase.caseNumber() == null || parsedCase.caseNumber().isBlank()) {
                if (!cases.isEmpty() && cases.getLast().resultType() == header.resultType) {
                    cases.set(cases.size() - 1, appendContinuation(cases.getLast(), parsedCase));
                } else {
                    warnings.add("Ignored a case detail row without a preceding case number at row " + (rowIndex + 1) + ".");
                }
            } else {
                cases.add(parsedCase);
            }
        }

        if (header == null) {
            return null;
        }
        return new UploadResponse(readClient(sheet), List.copyOf(cases), List.copyOf(warnings));
    }

    private Header findHeader(Row row) {
        int courtColumn = -1;
        int caseNumberColumn = -1;
        int firstColumn = Math.max(0, row.getFirstCellNum());
        int lastColumn = row.getLastCellNum();
        for (int column = firstColumn; column < lastColumn; column++) {
            String text = cellText(row.getCell(column));
            if (text == null) {
                continue;
            }
            String value = text.toLowerCase(Locale.ROOT).trim();
            if (value.equals(COURT)) {
                courtColumn = column;
            } else if (value.equals(CASE_NUMBER)) {
                caseNumberColumn = column;
            }
        }
        if (courtColumn < 0 || caseNumberColumn < 0) {
            return null;
        }

        ResultType type = ResultType.CONVICTION;
        for (int column = firstColumn; column < lastColumn; column++) {
            String text = cellText(row.getCell(column));
            if (text == null) {
                continue;
            }
            String value = text.toLowerCase(Locale.ROOT).trim();
            if (value.startsWith("dismissed") || value.equals("ignored?") || value.equals("disposition")) {
                type = ResultType.NON_CONVICTION;
                break;
            }
        }
        return new Header(row.getRowNum(), courtColumn, caseNumberColumn, type);
    }

    private ParsedCase readCaseRow(Row row, Header header) {
        int base = header.courtColumn;
        String court = cellText(row.getCell(base));
        String caseNumber = cellText(row.getCell(header.caseNumberColumn));
        String charge = cellText(row.getCell(base + 2));
        String degree = cellText(row.getCell(base + 3));
        String restitution = header.resultType == ResultType.CONVICTION ? cellText(row.getCell(base + 4)) : null;
        String moneyOwed = header.resultType == ResultType.CONVICTION ? cellText(row.getCell(base + 5)) : null;
        String convictionDate = header.resultType == ResultType.CONVICTION ? cellDate(row.getCell(base + 6)) : null;
        String sentence = header.resultType == ResultType.CONVICTION ? cellText(row.getCell(base + 7)) : null;
        String finalDischargeDate = header.resultType == ResultType.CONVICTION ? cellDate(row.getCell(base + 8)) : null;
        String judge = cellText(row.getCell(header.resultType == ResultType.CONVICTION ? base + 9 : base + 6));
        String eligibility = cellText(row.getCell(header.resultType == ResultType.CONVICTION ? base + 10 : base + 7));
        String notes = cellText(row.getCell(header.resultType == ResultType.CONVICTION ? base + 11 : base + 8));
        String disposition = header.resultType == ResultType.NON_CONVICTION
                ? cellText(row.getCell(base + 4))
                : null;
        String decisionDate = header.resultType == ResultType.NON_CONVICTION
                ? cellDate(row.getCell(base + 5))
                : null;

        if ((caseNumber == null || caseNumber.isBlank()) && (charge == null || charge.isBlank())) {
            return null;
        }
        if (isEmpty(court, caseNumber, charge, degree, restitution, moneyOwed, convictionDate, sentence,
                finalDischargeDate, judge, eligibility, notes, disposition, decisionDate)) {
            return null;
        }

        return new ParsedCase(
                caseNumber == null || caseNumber.isBlank() ? null : UUID.randomUUID().toString(),
                header.resultType,
                court,
                caseNumber,
                nonEmptyList(charge),
                nonEmptyList(degree),
                restitution,
                moneyOwed,
                convictionDate,
                sentence,
                finalDischargeDate,
                judge,
                disposition,
                decisionDate,
                eligibility,
                parseEligibility(eligibility),
                notes);
    }

    private UploadResponse.Client readClient(Sheet sheet) {
        String name = null;
        String dob = null;
        String aliasesText = null;
        for (Row row : sheet) {
            for (Cell cell : row) {
                String text = cellText(cell);
                if (text == null) {
                    continue;
                }
                String label = text.toLowerCase(Locale.ROOT).replace(":", "").trim();
                if (!label.equals("client name") && !label.equals("client dob") && !label.equals("aliases")) {
                    continue;
                }
                String value = cellText(row.getCell(cell.getColumnIndex() + 1));
                if ("client name".equals(label)) {
                    name = value;
                } else if ("client dob".equals(label)) {
                    dob = cellDate(row.getCell(cell.getColumnIndex() + 1));
                } else {
                    aliasesText = value;
                }
            }
        }
        List<String> aliases = aliasesText == null || aliasesText.isBlank()
                ? List.of()
                : java.util.Arrays.stream(aliasesText.split("[;,]"))
                    .map(String::trim)
                    .filter(value -> !value.isEmpty())
                    .toList();
        return new UploadResponse.Client(name, dob, aliases);
    }

    private ParsedCase appendContinuation(ParsedCase current, ParsedCase continuation) {
        return new ParsedCase(
                current.id(),
                current.resultType(),
                firstNonBlank(current.court(), continuation.court()),
                current.caseNumber(),
                append(current.charges(), continuation.charges()),
                append(current.degrees(), continuation.degrees()),
                firstNonBlank(current.restitutionOwed(), continuation.restitutionOwed()),
                firstNonBlank(current.moneyOwed(), continuation.moneyOwed()),
                firstNonBlank(current.convictionDate(), continuation.convictionDate()),
                appendText(current.sentence(), continuation.sentence()),
                firstNonBlank(current.finalDischargeDate(), continuation.finalDischargeDate()),
                firstNonBlank(current.judgeName(), continuation.judgeName()),
                appendText(current.disposition(), continuation.disposition()),
                firstNonBlank(current.decisionDate(), continuation.decisionDate()),
                firstNonBlank(current.eligibility(), continuation.eligibility()),
                current.eligible() == null ? continuation.eligible() : current.eligible(),
                appendText(current.notes(), continuation.notes()));
    }

    private String cellText(Cell cell) {
        if (cell == null || cell.getCellType() == CellType.BLANK) {
            return null;
        }
        String value = formatter.formatCellValue(cell).trim();
        return value.isEmpty() ? null : value;
    }

    private String cellDate(Cell cell) {
        if (cell == null) {
            return null;
        }
        if (cell.getCellType() == CellType.NUMERIC
                && (DateUtil.isCellDateFormatted(cell) || cell.getNumericCellValue() > 0)) {
            return cell.getLocalDateTimeCellValue().toLocalDate().toString();
        }
        String value = cellText(cell);
        if (value == null) {
            return null;
        }
        return value;
    }

    private Boolean parseEligibility(String value) {
        if (value == null) {
            return null;
        }
        String normalized = value.toLowerCase(Locale.ROOT).trim();
        if (normalized.startsWith("yes") || normalized.startsWith("eligible")
                || normalized.startsWith("seal") || normalized.startsWith("expunge")) {
            return true;
        }
        if (normalized.startsWith("not eligible") || normalized.startsWith("no")) {
            return false;
        }
        return null;
    }

    private List<String> nonEmptyList(String value) {
        return value == null ? List.of() : List.of(value);
    }

    private List<String> append(List<String> current, List<String> next) {
        List<String> result = new ArrayList<>(current);
        result.addAll(next);
        return List.copyOf(result);
    }

    private String appendText(String current, String next) {
        if (current == null || current.isBlank()) {
            return next;
        }
        if (next == null || next.isBlank()) {
            return current;
        }
        return current + "\n" + next;
    }

    private String firstNonBlank(String current, String next) {
        return current == null || current.isBlank() ? next : current;
    }

    private boolean isEmpty(String... values) {
        for (String value : values) {
            if (value != null && !value.isBlank()) {
                return false;
            }
        }
        return true;
    }

    private record Header(int rowIndex, int courtColumn, int caseNumberColumn, ResultType resultType) {
    }
}
