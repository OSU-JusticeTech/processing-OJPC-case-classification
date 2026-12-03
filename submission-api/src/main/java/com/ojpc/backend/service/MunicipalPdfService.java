package com.ojpc.backend.service;

import com.ojpc.backend.dto.MunicipalPdfRequest;
import com.ojpc.backend.dto.MunicipalPdfRequest.Address;
import com.ojpc.backend.dto.MunicipalPdfRequest.CaseForm;
import com.ojpc.backend.dto.MunicipalPdfRequest.Client;
import com.ojpc.backend.dto.MunicipalPdfRequest.Employment;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

import static com.ojpc.backend.service.PdfValues.clean;
import static com.ojpc.backend.service.PdfValues.date;
import static com.ojpc.backend.service.PdfValues.employed;
import static com.ojpc.backend.service.PdfValues.isBlank;
import static com.ojpc.backend.service.PdfValues.ssn;
import static com.ojpc.backend.service.PdfValues.text;

@Service
public class MunicipalPdfService {

    private static final String TEMPLATE = "pdf-templates/HamCo Municipal Court Sealing Expungement.pdf";
    private static final Map<String, String> APPLICATION_FIELDS = Map.of(
            "EXPUNGE_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE",
            "Application to expunge a record of conviction or bail forfeiture pursuant to RC295332",
            "SEAL_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE",
            "Application to seal a record of conviction or bail forfeiture pursuant to RC295332",
            "EXPUNGE_RECORD_OF_NON_CONVICTION",
            "Application to expunge a record of nonconviction dismissalacquittal pursuant to RC295333",
            "SEAL_RECORD_OF_NON_CONVICTION",
            "Application to seal a record of nonconviction dismissalacquittal pursuant to RC295333");

    private static final Map<String, String> RESULT_DATE_FIELDS = Map.of(
            "EXPUNGE_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE", "Date of conviction",
            "SEAL_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE", "Date of conviction_2",
            "EXPUNGE_RECORD_OF_NON_CONVICTION", "Date of dismissalacquittal",
            "SEAL_RECORD_OF_NON_CONVICTION", "Date of dismissalacquittal_2");
    private static final Client NO_CLIENT = new Client(null, null, null, null, null, null, null, null, null);
    private static final Address NO_ADDRESS = new Address(null, null, null, null, false, null);
    private static final Employment NO_EMPLOYMENT = new Employment(null, null, null);
    private static final CaseForm NO_FORM = new CaseForm(null, null, null, null);

    private final PdfFormService pdfFormService;

    public MunicipalPdfService(PdfFormService pdfFormService) {
        this.pdfFormService = pdfFormService;
    }

    public byte[] generate(MunicipalPdfRequest request) throws IOException {
        try (var template = new ClassPathResource(TEMPLATE).getInputStream()) {
            return pdfFormService.fill(template, fieldValues(request));
        }
    }

    // The JUDGE field is left blank; staff don't know the judge until filing.
    Map<String, String> fieldValues(MunicipalPdfRequest request) {
        var client = Objects.requireNonNullElse(request.client(), NO_CLIENT);
        var address = Objects.requireNonNullElse(client.address(), NO_ADDRESS);
        var employment = Objects.requireNonNullElse(client.employment(), NO_EMPLOYMENT);
        var form = Objects.requireNonNullElse(request.form(), NO_FORM);
        Boolean isEmployed = employed(employment.isEmployed(), employment.currentEmployer(),
                employment.incomeSourcesIfUnemployed());
        var values = new LinkedHashMap<String, String>();

        values.put("CASE NO", text(form.caseNumber()));
        values.put("undefined", text(client.fullName()));
        APPLICATION_FIELDS.forEach((type, fieldName) ->
                values.put(fieldName, checkbox(type.equals(form.applicationType()))));
        // Only the chosen application's date field is filled; with no application type, none are.
        String resultField = RESULT_DATE_FIELDS.get(Objects.requireNonNullElse(form.applicationType(), ""));
        RESULT_DATE_FIELDS.values().forEach(fieldName ->
                values.put(fieldName, fieldName.equals(resultField) ? date(form.resultDate()) : ""));
        values.put("Charges", text(form.charges()));
        // The form's one address box asks for the new address if moving before the hearing
        values.put("Address if moving before hearing date please note new address",
                address.movingBeforeHearing() && !isBlank(address.futureAddressNote())
                        ? text(address.futureAddressNote())
                        : text(address.street()));
        values.put("City", text(address.city()));
        values.put("State", text(address.state()));
        values.put("Zip", text(address.zipCode()));
        values.put("Phone", text(client.phoneNumber()));
        values.put("DOB", date(client.dateOfBirth()));
        values.put("Social security number", ssn(client.ssn()));

        List<String> aliases = clean(client.aliases());
        values.put("List any aliases maiden name andor legal name changes since the age of 18 1",
                aliases.isEmpty() ? "None" : aliases.get(0));
        values.put("List any aliases maiden name andor legal name changes since the age of 18 2",
                aliases.size() < 2 ? "" : String.join("; ", aliases.subList(1, aliases.size())));
        values.put("assignments employment locations etc",
                String.join("; ", clean(client.residentialHistory())));
        values.put("Current place of employment", isEmployed == null ? ""
                : isEmployed ? text(employment.currentEmployer()) : "N/A");
        values.put("If not employed current sources of income", isEmployed == null ? ""
                : isEmployed ? "N/A" : text(employment.incomeSourcesIfUnemployed()));
        return values;
    }

    private static String checkbox(boolean selected) {
        return selected ? "On" : "Off";
    }
}
