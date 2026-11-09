package com.ojpc.backend.service;

import com.ojpc.backend.dto.CommonPleasPdfRequest;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.interactive.form.PDCheckBox;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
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
    void rejectsMissingConditionalValuesBeforeFilling() {
        var request = withOtherReason(request("SEAL", "CONVICTION", List.of("OTHER")), " ");

        var exception = assertThrows(IllegalArgumentException.class, () -> service.generate(request));
        assertTrue(exception.getMessage().contains("explanation"));
    }

    private static CommonPleasPdfRequest request(String action, String result, List<String> reasons) {
        return new CommonPleasPdfRequest(
                new CommonPleasPdfRequest.Client(
                        "James T.",
                        LocalDate.of(1989, 4, 12),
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
                        "Hon. A. Martinez",
                        action,
                        LocalDate.of(2020, 3, 14),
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
                form.caseNumber(), form.judgeName(), form.action(), form.resultDate(), form.charges(),
                form.resultType(), form.reasons(), otherReason);
        return new CommonPleasPdfRequest(request.client(), updated);
    }
}
