package com.ojpc.backend.security;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.RequestPostProcessor;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {"AUTH_MODE=dev", "APP_ENV=development", "server.address=127.0.0.1", "server.port=8080",
        "OJPC_LOCAL_DEV_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"})
@ActiveProfiles("dev")
class LocalDevSecurityTests {
    static final String KEY = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    @Autowired WebApplicationContext context;
    @Autowired ObjectMapper mapper;
    @Autowired LocalDevDataPolicy data;
    private MockMvc mvc;

    @BeforeEach void setup() { mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build(); }

    private static RequestPostProcessor local() {
        return request -> {
            request.setRemoteAddr("127.0.0.1");
            request.setLocalAddr("127.0.0.1");
            request.setLocalPort(8080);
            request.addHeader("Host", "localhost:8080");
            request.addHeader("Origin", "http://localhost:5173");
            request.addHeader("X-OJPC-Local-Dev", KEY);
            return request;
        };
    }

    private String login(String profile) throws Exception {
        var response = mvc.perform(post("/api/auth/dev/login").with(local()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"profile\":\"" + profile + "\"}"))
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.user.email").value(profile + "@example.invalid"))
                .andExpect(jsonPath("$.user.roles.length()").value(1))
                .andReturn().getResponse();
        var json = mapper.readTree(response.getContentAsString());
        assertTrue(json.get("expires_at").asLong() > java.time.Instant.now().getEpochSecond());
        assertEquals(32, java.util.Base64.getUrlDecoder().decode(json.get("access_token").asText()).length);
        return json.get("access_token").asText();
    }

    @Test void profileDiscoveryIsLocalOnlyAndNeverExposesTheRunKey() throws Exception {
        mvc.perform(get("/api/auth/dev").with(local())).andExpect(status().isOk())
                .andExpect(jsonPath("$.mode").value("dev")).andExpect(jsonPath("$.profiles.length()").value(4))
                .andExpect(result -> assertFalse(result.getResponse().getContentAsString().contains(KEY)));
        mvc.perform(get("/api/auth/dev")).andExpect(status().isForbidden());
        mvc.perform(get("/api/health").with(local())).andExpect(status().isOk());
    }

    @ParameterizedTest
    @CsvSource({"osu-developer,admin", "ojpc-staff,staff", "ojpc-attorney,attorney", "ojpc-rule-editor,rule_editor"})
    void everyProfileCanUseSyntheticUploadAndPdfButLogoutRevokesTheirApiSession(String profile, String role) throws Exception {
        String token = login(profile);
        String bearer = "Bearer " + token;
        mvc.perform(get("/api/auth/me").with(local()).header("Authorization", bearer))
                .andExpect(status().isOk()).andExpect(jsonPath("$.roles[0]").value(role));
        byte[] sample = mvc.perform(get("/api/auth/dev/sample").with(local()).header("Authorization", bearer))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray();
        mvc.perform(multipart("/api/upload").file(new MockMultipartFile("file", "synthetic.xlsx", "application/octet-stream", sample))
                        .with(local()).header("Authorization", bearer))
                .andExpect(status().isOk()).andExpect(jsonPath("$.client.fullName").value("Alex Synthetic"))
                .andExpect(jsonPath("$.cases.length()").value(2)).andExpect(jsonPath("$.cases[0].caseNumber").value("SYN-CP-001"));
        mvc.perform(post("/api/forms").with(local()).header("Authorization", bearer).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"courtForm\":\"MUNICIPAL\",\"client\":{\"fullName\":\"Edited Synthetic\"},\"form\":{\"caseNumber\":\"SYN-MUNI-001\"}}"))
                .andExpect(status().isOk()).andExpect(content().contentType(MediaType.APPLICATION_PDF));
        mvc.perform(post("/api/auth/dev/logout").with(local()).header("Authorization", bearer)).andExpect(status().isNoContent());
        mvc.perform(get("/api/auth/me").with(local()).header("Authorization", bearer)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/auth/dev/sample").with(local()).header("Authorization", bearer)).andExpect(status().isUnauthorized());
    }

    @ParameterizedTest
    @ValueSource(strings = {"{}", "{\"profile\":\"administrator\"}", "{\"profile\":\"osu-developer\",\"roles\":[\"admin\"]}",
            "{\"profile\":\"osu-developer\",\"email\":\"someone@osu.edu\"}", "{\"profile\":4}"})
    void browserCannotInventAnIdentityOrPermissions(String body) throws Exception {
        mvc.perform(post("/api/auth/dev/login").with(local()).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest());
    }

    @ParameterizedTest
    @ValueSource(strings = {"peer", "local-address", "host", "origin", "key", "forwarded", "missing-origin"})
    void networkAndProxyGuardsAreIndependentOfTheBearerSession(String failure) throws Exception {
        String bearer = "Bearer " + login("osu-developer");
        mvc.perform(get("/api/auth/me").with(local()).header("Authorization", bearer).with(request -> {
            switch (failure) {
                case "peer" -> request.setRemoteAddr("192.0.2.10");
                case "local-address" -> request.setLocalAddr("192.0.2.20");
                case "host" -> { request.removeHeader("Host"); request.addHeader("Host", "attacker.example:8080"); }
                case "origin" -> { request.removeHeader("Origin"); request.addHeader("Origin", "http://127.0.0.1:5173"); }
                case "key" -> { request.removeHeader("X-OJPC-Local-Dev"); request.addHeader("X-OJPC-Local-Dev", "incorrect"); }
                case "forwarded" -> request.addHeader("X-Forwarded-For", "127.0.0.1");
                case "missing-origin" -> request.removeHeader("Origin");
            }
            return request;
        })).andExpect(status().isForbidden());
    }

    @Test void localHeaderNeverReplacesAuthenticationForSensitiveEndpoints() throws Exception {
        for (String path : java.util.List.of("/api/auth/me", "/api/auth/dev/sample")) {
            mvc.perform(get(path).with(local())).andExpect(status().isUnauthorized());
            mvc.perform(get(path).with(local()).header("Authorization", "Bearer forged-token")).andExpect(status().isUnauthorized());
        }
        mvc.perform(post("/api/forms").with(local()).contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/upload").with(local())).andExpect(status().isUnauthorized());
    }

    @Test void unsignedTamperedAndNonSyntheticInputsAreBlocked() throws Exception {
        String bearer = "Bearer " + login("ojpc-staff");
        byte[] signed = data.sample();
        byte[] unsigned = data.checkedUpload(signed);
        byte[] tampered = signed.clone();
        tampered[50] ^= 1;
        for (byte[] input : java.util.List.of(unsigned, tampered, new byte[] {1, 2, 3})) {
            mvc.perform(multipart("/api/upload").file(new MockMultipartFile("file", "cases.xlsx", "application/octet-stream", input))
                            .with(local()).header("Authorization", bearer)).andExpect(status().isUnprocessableContent());
        }
        mvc.perform(post("/api/forms").with(local()).header("Authorization", bearer).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"courtForm\":\"MUNICIPAL\",\"form\":{\"caseNumber\":\"C-2020-123\"}}"))
                .andExpect(status().isUnprocessableContent());
        mvc.perform(post("/api/cases/preview").with(local()).header("Authorization", bearer)
                        .contentType(MediaType.APPLICATION_JSON).content("{\"caseNumber\":\"C-2020-123\"}"))
                .andExpect(status().isUnprocessableContent());
        // A refused file is not lost access: the session must survive it.
        mvc.perform(get("/api/auth/me").with(local()).header("Authorization", bearer)).andExpect(status().isOk());
        mvc.perform(get("/api/pdf-demo/municipal").with(local()).header("Authorization", bearer)).andExpect(status().isForbidden());
    }
}
