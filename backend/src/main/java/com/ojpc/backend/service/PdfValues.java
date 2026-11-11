package com.ojpc.backend.service;

import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Locale;
import java.util.Objects;

/** Formats optional request values for the court PDFs. Missing values print blank; malformed ones print as typed. */
final class PdfValues {

    private static final DateTimeFormatter PDF_DATE = DateTimeFormatter.ofPattern("MM/dd/yyyy", Locale.US);

    private PdfValues() {
    }

    static String text(String value) {
        return value == null ? "" : value.trim();
    }

    static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }

    /** ISO dates (yyyy-MM-dd) print as MM/dd/yyyy. */
    static String date(String value) {
        String text = text(value);
        try {
            return PDF_DATE.format(LocalDate.parse(text));
        } catch (DateTimeParseException exception) {
            return text;
        }
    }

    /** Nine digits print as 000-00-0000. */
    static String ssn(String value) {
        String digits = text(value).replaceAll("\\D", "");
        return digits.length() == 9
                ? digits.substring(0, 3) + "-" + digits.substring(3, 5) + "-" + digits.substring(5)
                : text(value);
    }

    /** Trimmed, non-blank entries. */
    static List<String> clean(List<String> values) {
        return values == null ? List.of() : values.stream()
                .filter(Objects::nonNull)
                .map(String::trim)
                .filter(value -> !value.isEmpty())
                .toList();
    }

    /** Unknown employment status is inferred from which answer is filled; null when neither is. */
    static Boolean employed(Boolean isEmployed, String employer, String income) {
        if (isEmployed != null) {
            return isEmployed;
        }
        if (!isBlank(employer)) {
            return true;
        }
        return isBlank(income) ? null : false;
    }
}
