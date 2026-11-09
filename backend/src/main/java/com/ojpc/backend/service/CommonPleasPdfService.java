package com.ojpc.backend.service;

import com.ojpc.backend.dto.CommonPleasPdfRequest;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;

@Service
public class CommonPleasPdfService {

    private static final String TEMPLATE =
            "pdf-templates/HamCo Common Pleas Sealing and Expungement Packet.pdf";
    private static final DateTimeFormatter PDF_DATE = DateTimeFormatter.ofPattern("MM/dd/yyyy", Locale.US);

    private final PdfFormService pdfFormService;

    public CommonPleasPdfService(PdfFormService pdfFormService) {
        this.pdfFormService = pdfFormService;
    }

    public byte[] generate(CommonPleasPdfRequest request) throws IOException {
        validateConditionalFields(request);
        try (var template = new ClassPathResource(TEMPLATE).getInputStream()) {
            return pdfFormService.fill(template, fieldValues(request));
        }
    }

    Map<String, String> fieldValues(CommonPleasPdfRequest request) {
        var client = request.client();
        var address = client.address();
        var employment = client.employment();
        var form = request.form();
        var values = new LinkedHashMap<String, String>();

        values.put("v", client.fullName().trim());
        values.put("Judge", form.judgeName().trim());
        values.put("CaseNumbers", form.caseNumber().trim());
        values.put("Full Name", client.fullName().trim());
        values.put("Text3", joinedOrDefault(client.aliases(), "None"));
        values.put("Address", address.street().trim());
        values.put("City", address.city().trim());
        values.put("State", address.state().trim());
        values.put("ZIP", address.zipCode().trim());
        values.put("If moving before hearing date please note new address",
                address.movingBeforeHearing() ? address.futureAddressNote().trim() : "—");
        values.put("Date of Birth", PDF_DATE.format(client.dateOfBirth()));
        values.put("Social Security", formatSsn(client.ssn()));
        values.put("Phone", client.phoneNumber().trim());
        values.put("Email Address", client.email().trim());
        values.put("List anyall cities in which you have lived since the age of 18 including locations of colleges schools military assignments employment locations etc",
                String.join("; ", client.residentialHistory().stream().map(String::trim).toList()));
        values.put("Employment", employment.isEmployed()
                ? employment.currentEmployer().trim()
                : "N/A");
        values.put("Current Place of Employment If not employed current sources of income",
                employment.isEmployed() ? "N/A" : employment.incomeSourcesIfUnemployed().trim());
        values.put("Case NumberRow1", form.caseNumber().trim());
        values.put("fill_11", PDF_DATE.format(form.resultDate()));
        values.put("fill_12", form.charges().trim());
        values.put("Check Box1", checked("SEAL".equals(form.action())));
        values.put("Check Box2", checked("EXPUNGE".equals(form.action())));
        values.put("checkEmployment", checked(form.reasons().contains("EMPLOYMENT")));
        values.put("checkHousing", checked(form.reasons().contains("HOUSING")));
        values.put("checkEducation", checked(form.reasons().contains("EDUCATION")));
        values.put("checkOther", checked(form.reasons().contains("OTHER")));
        values.put("fill_3", form.reasons().contains("OTHER") ? form.otherReason().trim() : "");
        values.put("checkConviction", checked("CONVICTION".equals(form.resultType())));
        values.put("checkNotGuilty/Dismissal", checked("NOT_GUILTY_DISMISSAL".equals(form.resultType())));
        values.put("checkBailForfeiture", checked("BAIL_FORFEITURE".equals(form.resultType())));
        return values;
    }

    private static void validateConditionalFields(CommonPleasPdfRequest request) {
        var client = request.client();
        var address = client.address();
        var employment = client.employment();
        var form = request.form();

        if (address.movingBeforeHearing() && isBlank(address.futureAddressNote())) {
            throw new IllegalArgumentException("A new address is required when moving before the hearing.");
        }
        if (employment.isEmployed() && isBlank(employment.currentEmployer())) {
            throw new IllegalArgumentException("Current employer is required when employed.");
        }
        if (!employment.isEmployed() && isBlank(employment.incomeSourcesIfUnemployed())) {
            throw new IllegalArgumentException("Income sources are required when unemployed.");
        }
        if (form.reasons().contains("OTHER") && isBlank(form.otherReason())) {
            throw new IllegalArgumentException("An explanation is required when Other is selected as a reason.");
        }
        String phoneDigits = client.phoneNumber().replaceAll("\\D", "");
        if (phoneDigits.length() != 10 && !(phoneDigits.length() == 11 && phoneDigits.startsWith("1"))) {
            throw new IllegalArgumentException("Phone number must contain 10 digits, optionally preceded by 1.");
        }
    }

    private static String checked(boolean selected) {
        return selected ? "Yes" : "Off";
    }

    private static String joinedOrDefault(Iterable<String> values, String defaultValue) {
        if (values == null) {
            return defaultValue;
        }
        var cleaned = new ArrayList<String>();
        for (String value : values) {
            if (!isBlank(value)) {
                cleaned.add(value.trim());
            }
        }
        return cleaned.isEmpty() ? defaultValue : String.join("; ", cleaned);
    }

    private static String formatSsn(String ssn) {
        String digits = ssn.replaceAll("\\D", "");
        return digits.substring(0, 3) + "-" + digits.substring(3, 5) + "-" + digits.substring(5);
    }

    private static boolean isBlank(String value) {
        return value == null || value.isBlank();
    }
}
