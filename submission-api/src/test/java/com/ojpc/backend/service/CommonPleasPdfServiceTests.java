package com.ojpc.backend.service;

import com.ojpc.backend.dto.CommonPleasPdfRequest;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.interactive.form.PDCheckBox;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class CommonPleasPdfServiceTests {

    private final CommonPleasPdfService service = new CommonPleasPdfService(new PdfFormService());

    @Test
    void fillsPdfWithReviewDataAndPreservesSignatureFieldsForSigning() throws Exception {
        byte[] pdf = service.generate(request("SEAL", "CONVICTION", List.of("EMPLOYMENT", "OTHER")));

        try (var document = Loader.loadPDF(pdf)) {
            var form = document.getDocumentCatalog().getAcroForm();
            assertEquals("James T.", form.getField("Full Name").getValueAsString());
            assertEquals("James T.", form.getField("v").getValueAsString());
            assertEquals("B-1900000", form.getField("CaseNumbers").getValueAsString());
            assertEquals("B-1900000", form.getField("Case NumberRow1").getValueAsString());
            assertEquals("Jimmy T.; Jay T.", form.getField("Text3").getValueAsString());
            assertEquals("04/12/1989", form.getField("Date of Birth").getValueAsString());
            assertEquals("900-00-1234", form.getField("Social Security").getValueAsString());
            assertEquals("Cincinnati, OH; Dayton, OH",
                    form.getField("List anyall cities in which you have lived since the age of 18 including locations of colleges schools military assignments employment locations etc")
                            .getValueAsString());
            assertEquals("03/14/2020", form.getField("fill_11").getValueAsString());
            assertEquals("Controlled substance", form.getField("fill_12").getValueAsString());
            assertEquals("Other reason", form.getField("fill_3").getValueAsString());
            assertTrue(((PDCheckBox) form.getField("Check Box1")).isChecked());
            assertFalse(((PDCheckBox) form.getField("Check Box2")).isChecked());
            assertTrue(((PDCheckBox) form.getField("checkEmployment")).isChecked());
            assertTrue(((PDCheckBox) form.getField("checkOther")).isChecked());
            assertTrue(((PDCheckBox) form.getField("checkConviction")).isChecked());
            assertEquals("", form.getField("Date").getValueAsString());
            assertEquals("", form.getField("applicable sealing or expungement requirements under RC Chapter 2953 are met")
                    .getValueAsString());
        }
    }

    @Test
    void mapsExpungementDismissalAndUnemploymentFields() throws Exception {
        var request = withEmployment(request("EXPUNGE", "NOT_GUILTY_DISMISSAL", List.of("HOUSING")), false);
        byte[] pdf = service.generate(request);

        try (var document = Loader.loadPDF(pdf)) {
            var form = document.getDocumentCatalog().getAcroForm();
            assertTrue(((PDCheckBox) form.getField("Check Box2")).isChecked());
            assertTrue(((PDCheckBox) form.getField("checkNotGuilty/Dismissal")).isChecked());
            assertTrue(((PDCheckBox) form.getField("checkHousing")).isChecked());
            assertEquals("N/A", form.getField("Employment").getValueAsString());
            assertEquals("Benefits", form.getField("Current Place of Employment If not employed current sources of income")
                    .getValueAsString());
        }
    }

    @Test
    void leavesTheJudgeBlankForFiling() throws Exception {
        try (var document = Loader.loadPDF(service.generate(request("SEAL", "CONVICTION", List.of("HOUSING"))))) {
            assertEquals("", document.getDocumentCatalog().getAcroForm().getField("Judge").getValueAsString());
        }
    }

    @Test
    void fillsAPdfWithEverythingMissing() throws Exception {
        for (var request : List.of(new CommonPleasPdfRequest(null, null),
                new CommonPleasPdfRequest(new CommonPleasPdfRequest.Client(
                        null, null, null, null, null, null, null, null, null),
                        new CommonPleasPdfRequest.CaseForm(null, null, null, null, null, null, null)))) {
            try (var document = Loader.loadPDF(service.generate(request))) {
                var form = document.getDocumentCatalog().getAcroForm();
                assertEquals("", form.getField("Full Name").getValueAsString());
                assertEquals("", form.getField("fill_11").getValueAsString());
                assertEquals("", form.getField("Employment").getValueAsString());
                assertEquals("None", form.getField("Text3").getValueAsString());
                assertFalse(((PDCheckBox) form.getField("Check Box1")).isChecked());
                assertFalse(((PDCheckBox) form.getField("checkConviction")).isChecked());
            }
        }
    }

    @Test
    void printsMalformedValuesAsTypedAndBlankOtherReason() throws Exception {
        var request = withOtherReason(request("SEAL", "CONVICTION", List.of("OTHER")), " ");
        var client = request.client();
        var malformed = new CommonPleasPdfRequest(new CommonPleasPdfRequest.Client(
                client.fullName(), "12/31/89", "900-00-123", "555", "not-an-email", client.aliases(),
                client.residentialHistory(), client.address(), client.employment()), request.form());

        try (var document = Loader.loadPDF(service.generate(malformed))) {
            var form = document.getDocumentCatalog().getAcroForm();
            assertEquals("12/31/89", form.getField("Date of Birth").getValueAsString());
            assertEquals("900-00-123", form.getField("Social Security").getValueAsString());
            assertEquals("555", form.getField("Phone").getValueAsString());
            assertEquals("not-an-email", form.getField("Email Address").getValueAsString());
            assertTrue(((PDCheckBox) form.getField("checkOther")).isChecked());
            assertEquals("", form.getField("fill_3").getValueAsString());
        }
    }

    private static CommonPleasPdfRequest request(String action, String result, List<String> reasons) {
        return new CommonPleasPdfRequest(
                new CommonPleasPdfRequest.Client(
                        "James T.",
                        "1989-04-12",
                        "900-00-1234",
                        "(513) 555-0142",
                        "james.t@example.com",
                        List.of("Jimmy T.", "Jay T."),
                        List.of("Cincinnati, OH", "Dayton, OH"),
                        new CommonPleasPdfRequest.Address(
                                "123 Elm St", "Cincinnati", "OH", "45202", false, ""),
                        new CommonPleasPdfRequest.Employment(true, "Example Co.", "")),
                new CommonPleasPdfRequest.CaseForm(
                        "B-1900000",
                        action,
                        "2020-03-14",
                        "Controlled substance",
                        result,
                        reasons,
                        "Other reason"));
    }

    private static CommonPleasPdfRequest withEmployment(CommonPleasPdfRequest request, boolean employed) {
        var client = request.client();
        var updated = new CommonPleasPdfRequest.Client(
                client.fullName(), client.dateOfBirth(), client.ssn(), client.phoneNumber(), client.email(),
                client.aliases(), client.residentialHistory(), client.address(),
                new CommonPleasPdfRequest.Employment(employed, employed ? "Example Co." : "",
                        employed ? "" : "Benefits"));
        return new CommonPleasPdfRequest(updated, request.form());
    }

    private static CommonPleasPdfRequest withOtherReason(CommonPleasPdfRequest request, String otherReason) {
        var form = request.form();
        var updated = new CommonPleasPdfRequest.CaseForm(
                form.caseNumber(), form.action(), form.resultDate(), form.charges(),
                form.resultType(), form.reasons(), otherReason);
        return new CommonPleasPdfRequest(request.client(), updated);
    }
}
