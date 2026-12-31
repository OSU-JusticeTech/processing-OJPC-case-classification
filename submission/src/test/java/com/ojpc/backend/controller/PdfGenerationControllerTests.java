package com.ojpc.backend.controller;

import org.apache.pdfbox.Loader;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.node.ObjectNode;

import java.util.stream.Stream;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = "AUTH_MODE=entra")
class PdfGenerationControllerTests {

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private ObjectMapper mapper;

    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        mockMvc = MockMvcBuilders.webAppContextSetup(context).build();
    }

    @Test
    void downloadsCommonPleasPdfThroughTheSharedEndpoint() throws Exception {
        mockMvc.perform(post("/api/forms")
                        .contentType(MediaType.APPLICATION_JSON)
                        .accept(MediaType.APPLICATION_PDF)
                        .content(commonPleasRequest()))
                .andExpect(status().isOk())
                .andExpect(content().contentType(MediaType.APPLICATION_PDF))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION,
                        "attachment; filename=\"common-pleas-application.pdf\""))
                .andExpect(result -> assertTrue(new String(result.getResponse().getContentAsByteArray(),
                        java.nio.charset.StandardCharsets.ISO_8859_1).startsWith("%PDF-")));
    }

    @Test
    void downloadsMunicipalPdfThroughTheSharedEndpoint() throws Exception {
        mockMvc.perform(post("/api/forms")
                        .contentType(MediaType.APPLICATION_JSON)
                        .accept(MediaType.APPLICATION_PDF)
                        .content(municipalRequest()))
                .andExpect(status().isOk())
                .andExpect(content().contentType(MediaType.APPLICATION_PDF))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION,
                        "attachment; filename=\"municipal-application.pdf\""))
                .andExpect(result -> assertTrue(new String(result.getResponse().getContentAsByteArray(),
                        java.nio.charset.StandardCharsets.ISO_8859_1).startsWith("%PDF-")));
    }

    @ParameterizedTest
    @MethodSource("courtRequests")
    void regeneratesEachDownloadFromTheLatestReviewedData(String request) throws Exception {
        for (String name : new String[]{"First Example", "Updated Example"}) {
            byte[] pdf = mockMvc.perform(post("/api/forms")
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(request.replace("James T.", name)))
                    .andExpect(status().isOk())
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                    .andReturn().getResponse().getContentAsByteArray();
            try (var document = Loader.loadPDF(pdf)) {
                String field = request.contains("COMMON_PLEAS") ? "Full Name" : "undefined";
                assertEquals(name, document.getDocumentCatalog().getAcroForm().getField(field).getValueAsString());
            }
        }
    }

    static Stream<String> courtRequests() {
        return Stream.of(commonPleasRequest(), municipalRequest());
    }

    @ParameterizedTest
    @MethodSource("incompleteRequests")
    void downloadsEvenWithMissingOrMalformedValues(String request) throws Exception {
        mockMvc.perform(post("/api/forms").contentType(MediaType.APPLICATION_JSON).content(request))
                .andExpect(status().isOk())
                .andExpect(content().contentType(MediaType.APPLICATION_PDF));
    }

    static Stream<String> incompleteRequests() {
        return Stream.of(
                "{\"courtForm\":\"COMMON_PLEAS\"}",
                "{\"courtForm\":\"MUNICIPAL\",\"client\":{},\"form\":{}}",
                municipalRequest().replace("1989-04-12", "1989-02-30"),
                municipalRequest().replace("2020-03-14", "2999-03-14"),
                municipalRequest().replace("(513) 555-0142", ""),
                municipalRequest().replace("(513) 555-0142", "123"),
                municipalRequest().replace("900-00-1234", "900-00-123"),
                municipalRequest().replace("\"OH\"", "\"Ohio\""),
                municipalRequest().replace("45202", "4520"),
                municipalRequest().replace("\"Cincinnati, OH\"", "null"),
                municipalRequest().replace("\"isEmployed\":true", "\"isEmployed\":null"),
                municipalRequest().replace("Example Co.", ""),
                municipalRequest().replace("\"movingBeforeHearing\":false", "\"movingBeforeHearing\":true"),
                municipalRequest().replace("SEAL_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE", ""),
                commonPleasRequest().replace("james.t@example.com", "not-an-email"),
                commonPleasRequest().replace("[\"EMPLOYMENT\"]", "[null]"),
                commonPleasRequest().replace("[\"EMPLOYMENT\"]", "[]"),
                commonPleasRequest().replace("[\"EMPLOYMENT\"]", "[\"OTHER\"]"),
                commonPleasRequest().replace("\"SEAL\"", "\"\""));
    }

    @Test
    void rejectsAWrongJsonShapeWithoutEchoingClientData() throws Exception {
        mockMvc.perform(post("/api/forms")
                        .contentType(MediaType.APPLICATION_JSON)
                        .accept(MediaType.APPLICATION_PDF)
                        .content(municipalRequest().replace("[\"Jimmy T.\"]", "{\"secret\":\"sensitive-alias\"}")))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(content().string(not(containsString("sensitive-alias"))))
                .andExpect(content().string(not(containsString("James T."))));
    }

    @ParameterizedTest
    @MethodSource("invalidRequests")
    void rejectsInvalidRequestsWithAnActionableUncachedError(String request) throws Exception {
        mockMvc.perform(post("/api/forms").contentType(MediaType.APPLICATION_JSON).content(request))
                .andExpect(status().isBadRequest())
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("detail").isNotEmpty());
    }

    // Only a missing or unknown court and malformed JSON are rejected; user data never is.
    static Stream<String> invalidRequests() {
        return Stream.of(
                "{}",
                "{",
                municipalRequest().replace("MUNICIPAL", "UNKNOWN"),
                municipalRequest().replace("\"MUNICIPAL\"", "null"));
    }

    @Test
    void ignoresUnusedPropertiesIncludingAnOldJudgeName() throws Exception {
        ObjectNode request = (ObjectNode) mapper.readTree(municipalRequest());
        ObjectNode client = (ObjectNode) request.get("client");
        client.put("firstName", "James");
        client.put("lastName", "T.");
        client.put("primaryReason", "EMPLOYMENT");
        client.put("otherReasonExplanation", "");
        client.put("email", "");
        ((ObjectNode) request.get("form")).put("judgeName", "Hon. B. Lee");
        mockMvc.perform(post("/api/forms").contentType(MediaType.APPLICATION_JSON)
                        .content(mapper.writeValueAsString(request)))
                .andExpect(status().isOk())
                .andExpect(content().contentType(MediaType.APPLICATION_PDF));
    }

    private static String commonPleasRequest() {
        return """
                {
                  "courtForm": "COMMON_PLEAS",
                  "client": {
                    "fullName": "James T.",
                    "dateOfBirth": "1989-04-12",
                    "ssn": "900-00-1234",
                    "phoneNumber": "(513) 555-0142",
                    "email": "james.t@example.com",
                    "aliases": ["Jimmy T."],
                    "residentialHistory": ["Cincinnati, OH"],
                    "address": {"street":"123 Elm St","city":"Cincinnati","state":"OH","zipCode":"45202",
                      "movingBeforeHearing":false,"futureAddressNote":""},
                    "employment": {"isEmployed":true,"currentEmployer":"Example Co.","incomeSourcesIfUnemployed":""}
                  },
                  "form": {
                    "caseNumber":"B-1900000","action":"SEAL",
                    "resultDate":"2020-03-14","charges":"Possession of a Controlled Substance",
                    "resultType":"CONVICTION","reasons":["EMPLOYMENT"],"otherReason":""
                  }
                }
                """;
    }

    private static String municipalRequest() {
        return """
                {
                  "courtForm": "MUNICIPAL",
                  "client": {
                    "fullName": "James T.",
                    "dateOfBirth": "1989-04-12",
                    "ssn": "900-00-1234",
                    "phoneNumber": "(513) 555-0142",
                    "email": "james.t@example.com",
                    "aliases": ["Jimmy T."],
                    "residentialHistory": ["Cincinnati, OH"],
                    "address": {"street":"123 Elm St","city":"Cincinnati","state":"OH","zipCode":"45202",
                      "movingBeforeHearing":false,"futureAddressNote":""},
                    "employment": {"isEmployed":true,"currentEmployer":"Example Co.","incomeSourcesIfUnemployed":""}
                  },
                  "form": {
                    "caseNumber":"C-18-CRB-000000",
                    "applicationType":"SEAL_RECORD_OF_CONVICTION_OR_BAIL_FORFEITURE",
                    "resultDate":"2020-03-14","charges":"Disorderly Conduct (M4)"
                  }
                }
                """;
    }
}
