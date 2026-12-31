package com.ojpc.backend.controller;

import com.ojpc.backend.dto.PdfGenerationRequest;
import com.ojpc.backend.service.PdfGenerationService;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

import java.io.IOException;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class PdfGenerationFailureTests {

    @ParameterizedTest
    @EnumSource(PdfGenerationRequest.CourtForm.class)
    void generationFailureReturnsASafeErrorInsteadOfADownload(PdfGenerationRequest.CourtForm court) throws Exception {
        var service = mock(PdfGenerationService.class);
        when(service.generate(any())).thenThrow(new IOException("private-template-location"));
        var mvc = MockMvcBuilders.standaloneSetup(new PdfGenerationController(service,
                new com.ojpc.backend.security.LocalDevDataPolicy(com.ojpc.backend.security.LocalDevSettings.entra()))).build();

        mvc.perform(post("/api/forms")
                        .contentType(MediaType.APPLICATION_JSON)
                        .accept(MediaType.APPLICATION_PDF)
                        .content("""
                                {"courtForm":"%s","client":{},"form":{}}
                                """.formatted(court)))
                .andExpect(status().isInternalServerError())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(header().doesNotExist(HttpHeaders.CONTENT_DISPOSITION))
                .andExpect(jsonPath("detail").value("Could not generate the PDF. Please try again."))
                .andExpect(content().string(not(containsString("private-template-location"))));
    }
}
