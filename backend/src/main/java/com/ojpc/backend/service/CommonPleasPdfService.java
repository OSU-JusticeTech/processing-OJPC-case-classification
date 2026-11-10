package com.ojpc.backend.service;

import com.ojpc.backend.dto.CommonPleasPdfRequest;
import com.ojpc.backend.dto.CommonPleasPdfRequest.Address;
import com.ojpc.backend.dto.CommonPleasPdfRequest.CaseForm;
import com.ojpc.backend.dto.CommonPleasPdfRequest.Client;
import com.ojpc.backend.dto.CommonPleasPdfRequest.Employment;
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
public class CommonPleasPdfService {

    private static final String TEMPLATE =
            "pdf-templates/HamCo Common Pleas Sealing and Expungement Packet.pdf";
    private static final Client NO_CLIENT = new Client(null, null, null, null, null, null, null, null, null);
    private static final Address NO_ADDRESS = new Address(null, null, null, null, false, null);
    private static final Employment NO_EMPLOYMENT = new Employment(null, null, null);
    private static final CaseForm NO_FORM = new CaseForm(null, null, null, null, null, null, null);

    private final PdfFormService pdfFormService;

    public CommonPleasPdfService(PdfFormService pdfFormService) {
        this.pdfFormService = pdfFormService;
    }

    public byte[] generate(CommonPleasPdfRequest request) throws IOException {
        try (var template = new ClassPathResource(TEMPLATE).getInputStream()) {
            return pdfFormService.fill(template, fieldValues(request));
        }
    }

    // The Judge field is left blank; staff don't know the judge until filing.
    Map<String, String> fieldValues(CommonPleasPdfRequest request) {
        var client = Objects.requireNonNullElse(request.client(), NO_CLIENT);
        var address = Objects.requireNonNullElse(client.address(), NO_ADDRESS);
        var employment = Objects.requireNonNullElse(client.employment(), NO_EMPLOYMENT);
        var form = Objects.requireNonNullElse(request.form(), NO_FORM);
        List<String> reasons = clean(form.reasons());
        List<String> aliases = clean(client.aliases());
        Boolean isEmployed = employed(employment.isEmployed(), employment.currentEmployer(),
                employment.incomeSourcesIfUnemployed());
        var values = new LinkedHashMap<String, String>();

        values.put("v", text(client.fullName()));
        values.put("CaseNumbers", text(form.caseNumber()));
        values.put("Full Name", text(client.fullName()));
        values.put("Text3", aliases.isEmpty() ? "None" : String.join("; ", aliases));
        values.put("Address", text(address.street()));
        values.put("City", text(address.city()));
        values.put("State", text(address.state()));
        values.put("ZIP", text(address.zipCode()));
        values.put("If moving before hearing date please note new address",
                address.movingBeforeHearing() && !isBlank(address.futureAddressNote())
                        ? text(address.futureAddressNote()) : "—");
        values.put("Date of Birth", date(client.dateOfBirth()));
        values.put("Social Security", ssn(client.ssn()));
        values.put("Phone", text(client.phoneNumber()));
        values.put("Email Address", text(client.email()));
        values.put("List anyall cities in which you have lived since the age of 18 including locations of colleges schools military assignments employment locations etc",
                String.join("; ", clean(client.residentialHistory())));
        values.put("Employment", isEmployed == null ? ""
                : isEmployed ? text(employment.currentEmployer()) : "N/A");
        values.put("Current Place of Employment If not employed current sources of income", isEmployed == null ? ""
                : isEmployed ? "N/A" : text(employment.incomeSourcesIfUnemployed()));
        values.put("Case NumberRow1", text(form.caseNumber()));
        values.put("fill_11", date(form.resultDate()));
        values.put("fill_12", text(form.charges()));
        values.put("Check Box1", checked("SEAL".equals(form.action())));
        values.put("Check Box2", checked("EXPUNGE".equals(form.action())));
        values.put("checkEmployment", checked(reasons.contains("EMPLOYMENT")));
        values.put("checkHousing", checked(reasons.contains("HOUSING")));
        values.put("checkEducation", checked(reasons.contains("EDUCATION")));
        values.put("checkOther", checked(reasons.contains("OTHER")));
        values.put("fill_3", reasons.contains("OTHER") ? text(form.otherReason()) : "");
        values.put("checkConviction", checked("CONVICTION".equals(form.resultType())));
        values.put("checkNotGuilty/Dismissal", checked("NOT_GUILTY_DISMISSAL".equals(form.resultType())));
        values.put("checkBailForfeiture", checked("BAIL_FORFEITURE".equals(form.resultType())));
        return values;
    }

    private static String checked(boolean selected) {
        return selected ? "Yes" : "Off";
    }
}
