package com.ojpc.backend.service;

import com.ojpc.backend.dto.MunicipalPdfRequest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

@Service
public class MunicipalPdfService {

    private static final String TEMPLATE = "pdf-templates/HamCo Municipal Court Sealing Expungement.pdf";
    private static final DateTimeFormatter PDF_DATE = DateTimeFormatter.ofPattern("MM/dd/yyyy", Locale.US);
    private static final Map<String, String> APPLICATION_FIELDS = Map.of(
            "EXPUNGE_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE",
            "Application to expunge a record of conviction or bail forfeiture pursuant to RC295332",
            "SEAL_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE",
            "Application to seal a record of conviction or bail forfeiture pursuant to RC295332",
            "EXPUNGE_RECORD_OF_NON_CONVICTION",
            "Application to expunge a record of nonconviction dismissalacquittal pursuant to RC295333",
            "SEAL_RECORD_OF_NON_CONVICTION",
            "Application to seal a record of nonconviction dismissalacquittal pursuant to RC295333");

    private final PdfFormService pdfFormService;

    public MunicipalPdfService(PdfFormService pdfFormService) {
        this.pdfFormService = pdfFormService;
    }

    public byte[] generate(MunicipalPdfRequest request) throws IOException {
        validateConditionalFields(request);
        try (var template = new ClassPathResource(TEMPLATE).getInputStream()) {
            return pdfFormService.fill(template, fieldValues(request));
        }
    }

    Map<String, String> fieldValues(MunicipalPdfRequest request) {
        var client = request.client();
        var address = client.address();
        var employment = client.employment();
        var form = request.form();
        var values = new LinkedHashMap<String, String>();

        values.put("CASE NO", form.caseNumber().trim());
        values.put("JUDGE", form.judgeName().trim());
        values.put("undefined", client.fullName().trim());
        APPLICATION_FIELDS.forEach((type, fieldName) ->
                values.put(fieldName, checkbox(type.equals(form.applicationType()))));
        String resultField = resultDateField(form.applicationType());
        for (String fieldName : List.of(
                "Date of conviction",
                "Date of conviction_2",
                "Date of dismissalacquittal",
                "Date of dismissalacquittal_2")) {
            values.put(fieldName, fieldName.equals(resultField) ? PDF_DATE.format(form.resultDate()) : "");
        }
        values.put("Charges", form.charges().trim());
        // The future address is a free-form note, so it cannot replace the street
        // while retaining the current city/state/ZIP. Keep both addresses labeled.
        values.put("Address if moving before hearing date please note new address",
                address.street().trim() + (address.movingBeforeHearing()
                        ? " (moving to: " + address.futureAddressNote().trim() + ")" : ""));
        values.put("City", address.city().trim());
        values.put("State", address.state().trim());
        values.put("Zip", address.zipCode().trim());
        values.put("Phone", client.phoneNumber().trim());
        values.put("DOB", PDF_DATE.format(client.dateOfBirth()));
        values.put("Social security number", formatSsn(client.ssn()));

        List<String> aliases = clean(client.aliases());
        values.put("List any aliases maiden name andor legal name changes since the age of 18 1",
                aliases.isEmpty() ? "None" : aliases.get(0));
        values.put("List any aliases maiden name andor legal name changes since the age of 18 2",
                aliases.size() < 2 ? "" : String.join("; ", aliases.subList(1, aliases.size())));
        values.put("assignments employment locations etc",
                String.join("; ", clean(client.residentialHistory())));
        values.put("Current place of employment",
                employment.isEmployed() ? employment.currentEmployer().trim() : "N/A");
        values.put("If not employed current sources of income",
                employment.isEmployed() ? "N/A" : employment.incomeSourcesIfUnemployed().trim());
        return values;
    }

    private static void validateConditionalFields(MunicipalPdfRequest request) {
        var client = request.client();
        var address = client.address();
        var employment = client.employment();
        String digits = client.phoneNumber().replaceAll("\\D", "");
        if (digits.length() != 10 && !(digits.length() == 11 && digits.startsWith("1"))) {
            throw new IllegalArgumentException("Phone number must contain 10 digits, optionally preceded by 1.");
        }
        if (address.movingBeforeHearing() && isBlank(address.futureAddressNote())) {
            throw new IllegalArgumentException("A new address is required when moving before the hearing.");
        }
        if (employment.isEmployed() && isBlank(employment.currentEmployer())) {
            throw new IllegalArgumentException("Current employer is required when employed.");
        }
        if (!employment.isEmployed() && isBlank(employment.incomeSourcesIfUnemployed())) {
            throw new IllegalArgumentException("Income sources are required when unemployed.");
        }
    }

    private static String resultDateField(String applicationType) {
        return switch (applicationType) {
            case "EXPUNGE_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE" -> "Date of conviction";
            case "SEAL_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE" -> "Date of conviction_2";
            case "EXPUNGE_RECORD_OF_NON_CONVICTION" -> "Date of dismissalacquittal";
            case "SEAL_RECORD_OF_NON_CONVICTION" -> "Date of dismissalacquittal_2";
            default -> throw new IllegalArgumentException("Unsupported Municipal application type.");
        };
    }

    private static List<String> clean(List<String> values) {
        if (values == null) {
            return List.of();
        }
        var cleaned = new ArrayList<String>();
        for (String value : values) {
            if (!isBlank(value)) {
                cleaned.add(value.trim());
            }
        }
        return cleaned;
    }

    private static String checkbox(boolean selected) {
        return selected ? "On" : "Off";
    }

    private static String formatSsn(String ssn) {
        String digits = ssn.replaceAll("\\D", "");
        return digits.substring(0, 3) + "-" + digits.substring(3, 5) + "-" + digits.substring(5);
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
