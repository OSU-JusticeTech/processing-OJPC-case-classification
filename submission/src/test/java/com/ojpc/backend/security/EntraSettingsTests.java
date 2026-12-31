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
                .withProperty("AUTH_SPA_CLIENT_ID", "44444444-4444-4444-8444-444444444444");
    }

    @ParameterizedTest
    @ValueSource(strings = {"AUTH_OJPC_TENANT_ID", "AUTH_OSU_TENANT_ID", "SUBMISSION_API_AUDIENCE",
            "AUTH_SPA_CLIENT_ID"})
    void missingOrPlaceholderSettingsFailClosed(String name) {
        for (String value : new String[] {"", "<configure-me>"}) {
            var settings = EntraSettings.from(valid().withProperty(name, value));
            assertFalse(settings.configured());
            assertThrows(JwtException.class, () -> new EntraJwtDecoder(settings).decode("not-a-token"));
        }
    }

    @Test
    void validTenantConfigurationDoesNotRequireUserEnrollment() {
        var settings = EntraSettings.from(valid());
        assertTrue(settings.configured());
        assertEquals(java.util.Set.of("11111111-1111-4111-8111-111111111111",
                "22222222-2222-4222-8222-222222222222"), settings.tenantIds());
        assertTrue(settings.corsOrigins().isEmpty());
        assertTrue(settings.approvedPersonalUsers().isEmpty());
        assertFalse(settings.authorized(EntraSettings.PERSONAL_TENANT, "55555555-5555-4555-8555-555555555555", null));
    }

    @Test
    void approvedPersonalPairsAreCanonicalAndDoNotBroadenOrganizationAccess() {
        String oid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
        var settings = EntraSettings.from(valid().withProperty("AUTH_APPROVED_PERSONAL_USERS",
                " " + EntraSettings.PERSONAL_TENANT.toUpperCase() + " : " + oid.toUpperCase() + " "));
        assertTrue(settings.configured());
        assertTrue(settings.authorized(EntraSettings.PERSONAL_TENANT, oid, null));
        assertFalse(settings.authorized(EntraSettings.PERSONAL_TENANT, "55555555-5555-4555-8555-555555555555", null));
        assertFalse(settings.authorized("88888888-8888-4888-8888-888888888888", oid, java.util.List.of("admin")));
        assertTrue(settings.authorized("11111111-1111-4111-8111-111111111111", oid, java.util.List.of("staff")));
    }

    @ParameterizedTest
    @ValueSource(strings = {"*", "someone@example.com", "<personal-user>",
            "9188040d-6c67-4c5b-b112-36a304b66dad", "9188040d-6c67-4c5b-b112-36a304b66dad:",
            "11111111-1111-4111-8111-111111111111:55555555-5555-4555-8555-555555555555",
            "9188040d-6c67-4c5b-b112-36a304b66dad:00000000-0000-0000-0000-000000000000",
            "9188040d-6c67-4c5b-b112-36a304b66dad:55555555-5555-4555-8555-555555555555,",
            "9188040d-6c67-4c5b-b112-36a304b66dad:55555555-5555-4555-8555-555555555555:extra"})
    void malformedPersonalApprovalFailsClosed(String value) {
        var settings = EntraSettings.from(valid().withProperty("AUTH_APPROVED_PERSONAL_USERS", value));
        assertFalse(settings.configured());
        assertFalse(settings.authorized("11111111-1111-4111-8111-111111111111", "55555555-5555-4555-8555-555555555555", null));
    }

    @ParameterizedTest
    @ValueSource(strings = {"AUTH_OJPC_TENANT_ID", "AUTH_OSU_TENANT_ID"})
    void consumerDirectoryCannotBeApprovedTenantWide(String setting) {
        assertFalse(EntraSettings.from(valid().withProperty(setting, EntraSettings.PERSONAL_TENANT)).configured());
    }

    @Test
    void ambiguousOrUnsafePolicyFailsClosed() {
        assertFalse(EntraSettings.from(valid().withProperty("AUTH_OSU_TENANT_ID", "11111111-1111-4111-8111-111111111111")).configured());
        assertFalse(EntraSettings.from(valid().withProperty("SUBMISSION_API_AUDIENCE", "44444444-4444-4444-8444-444444444444")).configured());
        assertFalse(EntraSettings.from(valid().withProperty("SUBMISSION_API_AUDIENCE", "00000003-0000-0000-c000-000000000000")).configured());
        assertFalse(EntraSettings.from(valid().withProperty("AUTH_REQUIRED_SCOPE", "")).configured());
        assertFalse(EntraSettings.from(valid().withProperty("AUTH_REQUIRED_SCOPE", "123")).configured());
        assertFalse(EntraSettings.from(valid().withProperty("AUTH_REQUIRED_SCOPE", "access:as_user")).configured());
        assertFalse(EntraSettings.from(valid().withProperty("AUTH_OJPC_TENANT_ID", "00000000-0000-0000-0000-000000000000")).configured());
        assertFalse(EntraSettings.from(valid().withProperty("AUTH_CORS_ORIGINS", "*")).configured());
        assertFalse(EntraSettings.from(valid().withProperty("AUTH_CORS_ORIGINS", "https://app.example.test/path")).configured());
    }
}
