package com.ojpc.backend.security;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.oauth2.jwt.JwtException;

import static org.junit.jupiter.api.Assertions.*;

class EntraSettingsTests {
    private MockEnvironment valid() {
        return new MockEnvironment()
                .withProperty("AUTH_OJPC_TENANT_ID", "11111111-1111-4111-8111-111111111111")
                .withProperty("AUTH_OSU_TENANT_ID", "22222222-2222-4222-8222-222222222222")
                .withProperty("SUBMISSION_API_AUDIENCE", "33333333-3333-4333-8333-333333333333")
                .withProperty("AUTH_SPA_CLIENT_ID", "44444444-4444-4444-8444-444444444444")
                .withProperty("AUTH_APPROVED_USERS", "11111111-1111-4111-8111-111111111111:55555555-5555-4555-8555-555555555555");
    }

    @ParameterizedTest
    @ValueSource(strings = {"AUTH_OJPC_TENANT_ID", "AUTH_OSU_TENANT_ID", "SUBMISSION_API_AUDIENCE",
            "AUTH_SPA_CLIENT_ID", "AUTH_APPROVED_USERS"})
    void missingOrPlaceholderSettingsFailClosed(String name) {
        for (String value : new String[] {"", "<configure-me>"}) {
            var settings = EntraSettings.from(valid().withProperty(name, value));
            assertFalse(settings.configured());
            assertThrows(JwtException.class, () -> new EntraJwtDecoder(settings).decode("not-a-token"));
        }
    }

    @Test
    void validConfigurationKeepsAuthorizationOnTheServer() {
        var settings = EntraSettings.from(valid());
        assertTrue(settings.configured());
        assertTrue(settings.approved("11111111-1111-4111-8111-111111111111", "55555555-5555-4555-8555-555555555555"));
        assertFalse(settings.approved("22222222-2222-4222-8222-222222222222", "55555555-5555-4555-8555-555555555555"));
        assertTrue(settings.corsOrigins().isEmpty());
    }

    @Test
    void ambiguousOrUnsafePolicyFailsClosed() {
        assertFalse(EntraSettings.from(valid().withProperty("AUTH_OSU_TENANT_ID", "11111111-1111-4111-8111-111111111111")).configured());
        assertFalse(EntraSettings.from(valid().withProperty("SUBMISSION_API_AUDIENCE", "44444444-4444-4444-8444-444444444444")).configured());
        assertFalse(EntraSettings.from(valid().withProperty("SUBMISSION_API_AUDIENCE", "00000003-0000-0000-c000-000000000000")).configured());
        assertFalse(EntraSettings.from(valid().withProperty("AUTH_APPROVED_USERS", "77777777-7777-4777-8777-777777777777:55555555-5555-4555-8555-555555555555")).configured());
        assertFalse(EntraSettings.from(valid().withProperty("AUTH_APPROVED_USERS", "11111111-1111-4111-8111-111111111111:55555555-5555-4555-8555-555555555555,")).configured());
        assertFalse(EntraSettings.from(valid().withProperty("AUTH_REQUIRED_SCOPE", "")).configured());
        assertFalse(EntraSettings.from(valid().withProperty("AUTH_REQUIRED_SCOPE", "123")).configured());
        assertFalse(EntraSettings.from(valid().withProperty("AUTH_REQUIRED_SCOPE", "access:as_user")).configured());
        assertFalse(EntraSettings.from(valid().withProperty("AUTH_OJPC_TENANT_ID", "00000000-0000-0000-0000-000000000000")).configured());
        assertFalse(EntraSettings.from(valid().withProperty("AUTH_CORS_ORIGINS", "*")).configured());
        assertFalse(EntraSettings.from(valid().withProperty("AUTH_CORS_ORIGINS", "https://app.example.test/path")).configured());
    }
}
