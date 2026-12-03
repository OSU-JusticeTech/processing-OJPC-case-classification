package com.ojpc.backend.controller;

import com.ojpc.backend.service.CourtFormDemoService;
import com.ojpc.backend.service.PdfFormService;
import org.apache.pdfbox.Loader;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class PdfDemoControllerTests {

    @ParameterizedTest
    @CsvSource({
            "common-pleas, common-pleas-synthetic-demo.pdf, Full Name",
            "municipal, municipal-synthetic-demo.pdf, undefined"
    })
    void downloadsFilledPdfWithAttachmentHeaders(String route, String filename, String nameField) throws Exception {
        var controller = new PdfDemoController(new CourtFormDemoService(new PdfFormService()));
        var mvc = MockMvcBuilders.standaloneSetup(controller).build();

        byte[] pdf = mvc.perform(get("/api/pdf-demo/" + route))
                .andExpect(status().isOk())
                .andExpect(content().contentType(MediaType.APPLICATION_PDF))
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + filename + "\""))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andReturn().getResponse().getContentAsByteArray();

        try (var document = Loader.loadPDF(pdf)) {
            assertEquals("Alex Example",
                    document.getDocumentCatalog().getAcroForm().getField(nameField).getValueAsString());
        }
    }
}
