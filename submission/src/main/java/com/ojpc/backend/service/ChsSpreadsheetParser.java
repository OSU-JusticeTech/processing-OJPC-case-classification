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
import java.util.Set;
import java.util.UUID;

@Service
public class ChsSpreadsheetParser {

    private static final String COURT = "court";
    private static final String CASE_NUMBER = "case number";

    // Header labels on the CHS summary rows. Two layouts have to be read. The
    // blank template and the hand-filled sheets write "Client name:" with the
    // value in the next column; the Processing export writes "Name" with the
    // value two columns over. Matching both spellings, and scanning rightward
    // for the value, is what lets one parser read both.
    private static final Set<String> CLIENT_NAME_LABELS =
            Set.of("name", "client name", "client");
    private static final Set<String> CLIENT_DOB_LABELS =
            Set.of("dob", "client dob", "date of birth");
    private static final Set<String> ALIAS_LABELS =
            Set.of("alias", "aliases", "client aliases");

    // Every label that can appear on a summary row. The rightward scan stops
    // at one of these, so an empty field reads as absent instead of swallowing
    // the next label's text: on the blank template "Client name:" is followed
    // by empty cells and then "Client DOB:", and without this the name would
    // come back as the string "Client DOB:".
    private static final Set<String> SUMMARY_LABELS = Set.of(
            "name", "client name", "client",
            "dob", "client dob", "date of birth",
            "alias", "aliases", "client aliases",
            "notes", "assessment",
            "compiled by", "compiler name", "signed by",
            "date", "conviction history spreadsheet");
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
                String label = normalizeLabel(text);
                int column = cell.getColumnIndex();
                if (name == null && CLIENT_NAME_LABELS.contains(label)) {
                    name = cellText(valueCellRightOf(row, column));
                } else if (dob == null && CLIENT_DOB_LABELS.contains(label)) {
                    dob = cellDate(valueCellRightOf(row, column));
                } else if (aliasesText == null && ALIAS_LABELS.contains(label)) {
                    aliasesText = cellText(valueCellRightOf(row, column));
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

    /**
     * The value for a summary-row label: the first non-empty cell to its
     * right, stopping at the next label.
     *
     * Not simply the adjacent cell. The Processing export leaves a spacer
     * column between "Name" and the name itself, so reading column + 1
     * returned blank and the client arrived with no identity at all, which is
     * most of what the court forms need.
     */
    private Cell valueCellRightOf(Row row, int labelColumn) {
        int lastColumn = row.getLastCellNum();
        for (int column = labelColumn + 1; column < lastColumn; column++) {
            Cell candidate = row.getCell(column);
            String text = cellText(candidate);
            if (text == null) {
                continue;
            }
            return SUMMARY_LABELS.contains(normalizeLabel(text)) ? null : candidate;
        }
        return null;
    }

    private String normalizeLabel(String text) {
        return text.toLowerCase(Locale.ROOT)
                .replace(":", "")
                .replace("?", "")
                .trim()
                .replaceAll("\\s+", " ");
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

    /**
     * Whether the sheet states that a remedy is available. Three-valued on
     * purpose: null means the sheet does not say, which is not the same as no.
     *
     * The Processing export writes one cell per charge carrying both remedies,
     * as "Seal: <verdict> [citations] | Expunge: <verdict> [citations]". This
     * used to test the whole cell with startsWith("seal"), so every such cell
     * read as eligible - including "Seal: Statutory bar", which is the engine
     * saying the charge cannot be sealed at all. A barred charge presented as
     * eligible is the one error here that could put a doomed application in
     * front of a court, so each remedy is now read on its own.
     */
    private Boolean parseEligibility(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        String normalized = value.toLowerCase(Locale.ROOT).trim();

        List<String> remedies = remedyVerdicts(normalized);
        if (remedies.isEmpty()) {
            return verdictOf(normalized);
        }

        boolean anyAvailable = false;
        boolean anyUnknown = false;
        boolean anyBarred = false;
        for (String remedy : remedies) {
            Boolean verdict = verdictOf(remedy);
            if (verdict == null) {
                anyUnknown = true;
            } else if (verdict) {
                anyAvailable = true;
            } else {
                anyBarred = true;
            }
        }
        // Sealing and expungement are alternatives, so one available remedy is
        // enough to call the charge eligible.
        if (anyAvailable) {
            return true;
        }
        // Only answer "no" when every remedy was evaluated and every one is
        // barred. A remedy the sheet does not state leaves the answer unknown.
        if (anyUnknown || !anyBarred) {
            return null;
        }
        return false;
    }

    /** The verdict text for each remedy named in a combined eligibility cell. */
    private List<String> remedyVerdicts(String normalized) {
        List<String> verdicts = new ArrayList<>();
        for (String part : normalized.split("\\|")) {
            String segment = part.trim();
            int colon = segment.indexOf(':');
            if (colon <= 0) {
                continue;
            }
            String remedy = segment.substring(0, colon).trim();
            if (remedy.equals("seal") || remedy.equals("expunge")) {
                verdicts.add(segment.substring(colon + 1).trim());
            }
        }
        return verdicts;
    }

    /**
     * One verdict phrase to a three-valued answer.
     *
     * Order matters. Workbooks exported before the wording became "Likely
     * eligible" say "No statutory bar", which begins with "no", so it has to be
     * recognized before a bare "no" is read as ineligible. The later clauses carry the hand-filled sheets, where a
     * reviewer writes "Yes, expunge" or "No, traffic case" by hand.
     */
    private Boolean verdictOf(String text) {
        if (text.startsWith("likely eligible") || text.contains("no statutory bar")) {
            return Boolean.TRUE;
        }
        // A pending waiting period rather than a permanent bar, but the answer
        // today is still no.
        if (text.contains("not yet eligible")) {
            return Boolean.FALSE;
        }
        if (text.contains("statutory bar")) {
            return Boolean.FALSE;
        }
        if (text.contains("review required")
                || text.contains("needs review")
                || text.contains("not evaluated")) {
            return null;
        }
        if (text.startsWith("not eligible")
                || text.contains("ineligible")
                || text.startsWith("cannot")) {
            return Boolean.FALSE;
        }
        if (text.startsWith("yes")) {
            return Boolean.TRUE;
        }
        if (text.startsWith("no")) {
            return Boolean.FALSE;
        }
        if (text.startsWith("eligible")) {
            return Boolean.TRUE;
        }
        // A reviewer may write only the remedy. Matched whole, because a cell
        // that merely begins with "seal" can go on to say the opposite.
        if (text.equals("seal") || text.equals("expunge")) {
            return Boolean.TRUE;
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
