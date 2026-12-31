package com.ojpc.backend.security;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {"AUTH_MODE=entra", "AUTH_OJPC_TENANT_ID=", "AUTH_OSU_TENANT_ID=",
        "AUTH_SPA_CLIENT_ID=", "SUBMISSION_API_AUDIENCE="})
class UnconfiguredAuthenticationTests {
    @Autowired WebApplicationContext context;

    @Test
    void missingSettingsCannotEnableAnyFallbackLogin() throws Exception {
        var mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
        mvc.perform(get("/api/health")).andExpect(status().isOk());
        mvc.perform(get("/api/auth/me")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/auth/identity")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/auth/identity").header("Authorization", "Bearer anything"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/auth/me").header("Authorization", "Bearer anything"))
                .andExpect(status().isUnauthorized());
        mvc.perform(post("/api/upload")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/forms")).andExpect(status().isUnauthorized());
        mvc.perform(post("/login").param("username", "fake@osu.edu").param("password", "fake"))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/auth/dev")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/auth/dev/login").contentType("application/json").content("{\"profile\":\"osu-developer\"}"))
                .andExpect(status().isUnauthorized());
    }
}
