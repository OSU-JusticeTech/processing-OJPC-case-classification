package com.ojpc.backend.service;

import com.ojpc.backend.dto.MunicipalPdfRequest;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.interactive.form.PDCheckBox;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;

class MunicipalPdfServiceTests {

    private final MunicipalPdfService service = new MunicipalPdfService(new PdfFormService());

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
            "EXPUNGE_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE|Application to expunge a record of conviction or bail forfeiture pursuant to RC295332|Date of conviction",
            "SEAL_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE|Application to seal a record of conviction or bail forfeiture pursuant to RC295332|Date of conviction_2",
            "EXPUNGE_RECORD_OF_NON_CONVICTION|Application to expunge a record of nonconviction dismissalacquittal pursuant to RC295333|Date of dismissalacquittal",
            "SEAL_RECORD_OF_NON_CONVICTION|Application to seal a record of nonconviction dismissalacquittal pursuant to RC295333|Date of dismissalacquittal_2"
    })
    void selectsExactlyOneApplicationAndItsDate(String applicationType, String selectedField, String dateField)
            throws Exception {
        try (var document = Loader.loadPDF(service.generate(request(applicationType)))) {
            var form = document.getDocumentCatalog().getAcroForm();
            int checked = 0;
            for (String field : new String[]{
                    "Application to expunge a record of conviction or bail forfeiture pursuant to RC295332",
                    "Application to seal a record of conviction or bail forfeiture pursuant to RC295332",
                    "Application to expunge a record of nonconviction dismissalacquittal pursuant to RC295333",
                    "Application to seal a record of nonconviction dismissalacquittal pursuant to RC295333"}) {
                if (((PDCheckBox) form.getField(field)).isChecked()) {
                    checked++;
                    assertEquals(selectedField, field);
                }
            }
            assertEquals(1, checked);
            assertEquals("03/14/2020", form.getField(dateField).getValueAsString());
            for (String field : List.of("Date of conviction", "Date of conviction_2",
                    "Date of dismissalacquittal", "Date of dismissalacquittal_2")) {
                assertEquals(field.equals(dateField) ? "03/14/2020" : "",
                        form.getField(field).getValueAsString());
            }
        }
    }

    @Test
    void mapsMunicipalClientFieldsAndLeavesApplicantSigningFieldsBlank() throws Exception {
        try (var document = Loader.loadPDF(service.generate(request(
                "SEAL_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE")))) {
            var form = document.getDocumentCatalog().getAcroForm();
            assertEquals("C-18-CRB-000000", form.getField("CASE NO").getValueAsString());
            assertEquals("", form.getField("JUDGE").getValueAsString());
            assertEquals("James T.", form.getField("undefined").getValueAsString());
            assertEquals("9 Oak Ave", form.getField("Address if moving before hearing date please note new address")
                    .getValueAsString());
            assertEquals("Cincinnati", form.getField("City").getValueAsString());
            assertEquals("OH", form.getField("State").getValueAsString());
            assertEquals("45202", form.getField("Zip").getValueAsString());
            assertEquals("(513) 555-0142", form.getField("Phone").getValueAsString());
            assertEquals("04/12/1989", form.getField("DOB").getValueAsString());
            assertEquals("900-00-1234", form.getField("Social security number").getValueAsString());
            assertEquals("Jimmy T.", form.getField(
                    "List any aliases maiden name andor legal name changes since the age of 18 1").getValueAsString());
            assertEquals("J. Tee; JT", form.getField(
                    "List any aliases maiden name andor legal name changes since the age of 18 2").getValueAsString());
            assertEquals("Cincinnati, OH; Dayton, OH",
                    form.getField("assignments employment locations etc").getValueAsString());
            assertEquals("Example Co.", form.getField("Current place of employment").getValueAsString());
            assertEquals("N/A", form.getField("If not employed current sources of income").getValueAsString());
            assertEquals("", form.getField("DATE").getValueAsString());
            assertEquals("", form.getField("Signature1_es_:signer:signature").getValueAsString());
            assertFalse(((PDCheckBox) form.getField(
                    "Application to expunge a record of conviction or bail forfeiture pursuant to RC295332"))
                    .isChecked());
        }
    }

    @Test
    void usesTheNewAddressWhenMovingAndIgnoresInactiveMoveNotes() throws Exception {
        var request = request("SEAL_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE");
        String futureAddress = "9 Oak Ave, Dayton, OH 45402";
        for (boolean moving : List.of(true, false)) {
            var updated = withClient(request, "(513) 555-0142", moving, true,
                    futureAddress, "Example Co.", "");
            try (var document = Loader.loadPDF(service.generate(updated))) {
                var form = document.getDocumentCatalog().getAcroForm();
                assertEquals(moving ? futureAddress : "123 Elm St",
                        form.getField("Address if moving before hearing date please note new address")
                                .getValueAsString());
                assertEquals("Cincinnati", form.getField("City").getValueAsString());
                assertEquals("OH", form.getField("State").getValueAsString());
                assertEquals("45202", form.getField("Zip").getValueAsString());
            }
        }
    }

    @Test
    void neverRejectsMissingOrMalformedValues() throws Exception {
        var request = request("SEAL_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE");
        var updated = withClient(request, "555", true, true, " ", " ", "");
        try (var document = Loader.loadPDF(service.generate(updated))) {
            var form = document.getDocumentCatalog().getAcroForm();
            assertEquals("555", form.getField("Phone").getValueAsString());
            assertEquals("123 Elm St", form.getField("Address if moving before hearing date please note new address")
                    .getValueAsString());
            assertEquals("", form.getField("Current place of employment").getValueAsString());
        }
    }

    @Test
    void fillsAPdfWithEverythingMissing() throws Exception {
        try (var document = Loader.loadPDF(service.generate(new MunicipalPdfRequest(null, null)))) {
            var form = document.getDocumentCatalog().getAcroForm();
            assertEquals("", form.getField("CASE NO").getValueAsString());
            assertEquals("", form.getField("undefined").getValueAsString());
            assertEquals("None", form.getField(
                    "List any aliases maiden name andor legal name changes since the age of 18 1").getValueAsString());
            for (String field : List.of("Date of conviction", "Date of conviction_2",
                    "Date of dismissalacquittal", "Date of dismissalacquittal_2")) {
                assertEquals("", form.getField(field).getValueAsString());
            }
            assertFalse(((PDCheckBox) form.getField(
                    "Application to seal a record of conviction or bail forfeiture pursuant to RC295332")).isChecked());
        }
    }

    private static MunicipalPdfRequest request(String applicationType) {
        return new MunicipalPdfRequest(
                new MunicipalPdfRequest.Client(
                        "James T.",
                        "1989-04-12",
                        "900-00-1234",
                        "(513) 555-0142",
                        "james.t@example.com",
                        List.of("Jimmy T.", "J. Tee", "JT"),
                        List.of("Cincinnati, OH", "Dayton, OH"),
                        new MunicipalPdfRequest.Address(
                                "123 Elm St", "Cincinnati", "OH", "45202", true, "9 Oak Ave"),
                        new MunicipalPdfRequest.Employment(true, "Example Co.", "")),
                new MunicipalPdfRequest.CaseForm(
                        "C-18-CRB-000000",
                        applicationType,
                        "2020-03-14",
                        "Disorderly Conduct (M4)"));
    }

    private static MunicipalPdfRequest withClient(
            MunicipalPdfRequest request,
            String phone,
            boolean moving,
            boolean employed,
            String futureAddress,
            String employer,
            String income) {
        var client = request.client();
        var address = client.address();
        var updated = new MunicipalPdfRequest.Client(
                client.fullName(), client.dateOfBirth(), client.ssn(), phone, client.email(), client.aliases(),
                client.residentialHistory(),
                new MunicipalPdfRequest.Address(address.street(), address.city(), address.state(), address.zipCode(),
                        moving, futureAddress),
                new MunicipalPdfRequest.Employment(employed, employer, income));
        return new MunicipalPdfRequest(updated, request.form());
    }
}
