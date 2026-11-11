package com.ojpc.backend.security;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jose.util.JSONObjectUtils;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.junit.jupiter.params.provider.Arguments;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Date;
import java.util.Map;
import java.util.function.Consumer;
import java.util.stream.Stream;

import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

@SpringBootTest(properties = {
        "AUTH_OJPC_TENANT_ID=11111111-1111-4111-8111-111111111111",
        "AUTH_OSU_TENANT_ID=22222222-2222-4222-8222-222222222222",
        "SUBMISSION_API_AUDIENCE=33333333-3333-4333-8333-333333333333",
        "AUTH_SPA_CLIENT_ID=44444444-4444-4444-8444-444444444444",
        "AUTH_APPROVED_USERS=11111111-1111-4111-8111-111111111111:55555555-5555-4555-8555-555555555555,22222222-2222-4222-8222-222222222222:66666666-6666-4666-8666-666666666666",
        "AUTH_REQUIRED_SCOPE=access_as_user",
        "AUTH_CORS_ORIGINS=https://app.example.test,http://localhost:5173"
})
@ActiveProfiles("dev")
@Import(SubmissionAuthenticationTests.SyntheticKeys.class)
class SubmissionAuthenticationTests {
    private static final String OJPC = "11111111-1111-4111-8111-111111111111";
    private static final String OSU = "22222222-2222-4222-8222-222222222222";
    private static final String AUDIENCE = "33333333-3333-4333-8333-333333333333";
    private static final String SPA = "44444444-4444-4444-8444-444444444444";
    private static final String OJPC_USER = "55555555-5555-4555-8555-555555555555";
    private static final String OSU_USER = "66666666-6666-4666-8666-666666666666";
    private static final RSAKey KEY = key();
    private static final HttpServer JWKS = startKeys();

    @Autowired WebApplicationContext context;
    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        // Exercise the actual servlet security filter chain, then the actual controllers.
        mvc = MockMvcBuilders.webAppContextSetup(context).apply(springSecurity()).build();
    }

    @AfterAll
    static void stopKeys() { JWKS.stop(0); }

    @TestConfiguration
    static class SyntheticKeys {
        @Bean @Primary
        JwtDecoder testJwtDecoder(EntraSettings settings) {
            return new EntraJwtDecoder(settings, tenant -> EntraJwtDecoder.decoderForTenant(tenant,
                    URI.create("http://127.0.0.1:" + JWKS.getAddress().getPort() + "/" + tenant)));
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {OJPC, OSU})
    void approvedOrganizationsCanAuthenticate(String tenant) throws Exception {
        String oid = tenant.equals(OJPC) ? OJPC_USER : OSU_USER;
        mvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + token(b ->
                        b.claim("tid", tenant).issuer(EntraSettings.issuer(tenant)).claim("oid", oid))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.tid").value(tenant))
                .andExpect(jsonPath("$.oid").value(oid))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().doesNotExist("Set-Cookie"))
                .andExpect(result -> assertNull(result.getRequest().getSession(false)));
    }

    @Test
    void domainLookingUsernameNeverApprovesAnUnknownUser() throws Exception {
        mvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + token(b ->
                        b.claim("oid", "77777777-7777-4777-8777-777777777777")
                                .claim("preferred_username", "not-approved@ohiojpc.org"))))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.detail").value(
                        "Access restricted. Your account is not approved for this application or lacks its required scope."));
    }

    @Test
    void sameObjectIdInAnotherTenantDoesNotInheritApproval() throws Exception {
        mvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + token(b ->
                        b.claim("tid", OSU).issuer(EntraSettings.issuer(OSU)))))
                .andExpect(status().isForbidden());
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "unrelated_scope", "access_as_user.extra"})
    void exactDelegatedScopeIsRequired(String scope) throws Exception {
        mvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + token(b -> b.claim("scp", scope))))
                .andExpect(status().isForbidden());
    }

    @Test
    void rolesDoNotReplaceTheDelegatedScope() throws Exception {
        mvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + token(b ->
                        b.claim("scp", null).claim("roles", java.util.List.of("access_as_user")))))
                .andExpect(status().isForbidden());
    }

    static Stream<Arguments> invalidTokens() {
        return Stream.of(
                Arguments.of("malformed", "not-a-jwt"),
                Arguments.of("expired", token(b -> b.expirationTime(Date.from(Instant.now().minusSeconds(60))))),
                Arguments.of("future nbf", token(b -> b.notBeforeTime(Date.from(Instant.now().plusSeconds(90))))),
                Arguments.of("future iat", token(b -> b.issueTime(Date.from(Instant.now().plusSeconds(90))))),
                Arguments.of("missing exp", token(b -> b.expirationTime(null))),
                Arguments.of("missing nbf", token(b -> b.notBeforeTime(null))),
                Arguments.of("missing iat", token(b -> b.issueTime(null))),
                Arguments.of("missing oid", token(b -> b.claim("oid", null))),
                Arguments.of("malformed oid", token(b -> b.claim("oid", "test@osu.edu"))),
                Arguments.of("missing tid", token(b -> b.claim("tid", null))),
                Arguments.of("missing issuer", token(b -> b.issuer(null))),
                Arguments.of("wrong issuer", token(b -> b.issuer(EntraSettings.issuer(OSU)))),
                Arguments.of("attacker issuer", token(b -> b.issuer("https://attacker.example/v2.0"))),
                Arguments.of("other organization", token(b -> b.claim("tid", "77777777-7777-4777-8777-777777777777"))),
                Arguments.of("ID token audience", token(b -> b.audience(SPA))),
                Arguments.of("Processing audience", token(b -> b.audience("88888888-8888-4888-8888-888888888888"))),
                Arguments.of("Graph audience", token(b -> b.audience("00000003-0000-0000-c000-000000000000"))),
                Arguments.of("missing audience", token(b -> b.audience((String) null))),
                Arguments.of("wrong authorized client", token(b -> b.claim("azp", AUDIENCE))),
                Arguments.of("missing authorized client", token(b -> b.claim("azp", null))),
                Arguments.of("v1 token", token(b -> b.claim("ver", "1.0"))),
                Arguments.of("application token", token(b -> b.claim("idtyp", "app"))),
                Arguments.of("malformed scope", token(b -> b.claim("scp", Map.of("scope", "access_as_user")))),
                Arguments.of("incorrect signature", sign(claims().build(), key())),
                Arguments.of("unsigned", new com.nimbusds.jwt.PlainJWT(claims().build()).serialize())
        );
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("invalidTokens")
    void invalidTokensAreUnauthorized(String reason, String bearer) throws Exception {
        mvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + bearer))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.status").value(401));
    }

    @ParameterizedTest
    @ValueSource(strings = {"/api/auth/me", "/api/pdf-demo/common-pleas", "/api/pdf-demo/municipal",
            "/api/cases", "/api/future-sensitive-endpoint"})
    void sensitiveReadsRequireBearerAuthentication(String path) throws Exception {
        mvc.perform(get(path)).andExpect(status().isUnauthorized());
    }

    @Test
    void directUnauthenticatedUploadsAndPdfAndPreviewRequestsAreBlocked() throws Exception {
        mvc.perform(multipart("/api/upload").file(new MockMultipartFile(
                        "file", "synthetic.xlsx", "application/octet-stream", new byte[] {1})))
                .andExpect(status().isUnauthorized());
        for (String path : java.util.List.of("/api/forms", "/api/cases/preview")) {
            mvc.perform(post(path).contentType(MediaType.APPLICATION_JSON).content("{}"))
                    .andExpect(status().isUnauthorized());
        }
    }

    @Test
    void cookieOrBasicCredentialsCannotAuthenticate() throws Exception {
        mvc.perform(get("/api/auth/me").cookie(new jakarta.servlet.http.Cookie("JSESSIONID", "fake")))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/auth/me").header("Authorization", "Basic dXNlcjpwYXNz"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void onlyAnExplicitCorsOriginCanPreflight() throws Exception {
        mvc.perform(options("/api/forms").header("Origin", "https://app.example.test")
                        .header("Access-Control-Request-Method", "POST")
                        .header("Access-Control-Request-Headers", "Authorization,Content-Type"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Origin", "https://app.example.test"))
                .andExpect(header().doesNotExist("Access-Control-Allow-Credentials"));
        mvc.perform(options("/api/forms").header("Origin", "https://attacker.example")
                        .header("Access-Control-Request-Method", "POST"))
                .andExpect(status().isForbidden());
    }

    @Test
    void viteForwardedBrowserOriginReachesTheAuthenticatedController() throws Exception {
        // Vite keeps the browser's Origin while changeOrigin rewrites Host to the API's host/port.
        // Spring therefore needs the exact public SPA origin even though the browser uses one origin.
        mvc.perform(post("http://localhost:8080/api/forms")
                        .header("Origin", "http://localhost:5173")
                        .header("Authorization", "Bearer " + token(b -> {}))
                        .contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.detail").exists())
                .andExpect(header().string("Access-Control-Allow-Origin", "http://localhost:5173"))
                .andExpect(header().string("Cache-Control", "no-store"));
    }

    @Test
    void healthIsTheOnlyPublicRead() throws Exception {
        mvc.perform(get("/api/health")).andExpect(status().isOk());
    }

    @ParameterizedTest
    @ValueSource(strings = {"wrong-key-issuer", "missing-key-issuer", "encryption-key"})
    void aValidSignatureCannotUseAKeyOutsideItsIssuerScope(String path) {
        var settings = EntraSettings.from(new MockEnvironment()
                .withProperty("AUTH_OJPC_TENANT_ID", OJPC).withProperty("AUTH_OSU_TENANT_ID", OSU)
                .withProperty("AUTH_SPA_CLIENT_ID", SPA).withProperty("SUBMISSION_API_AUDIENCE", AUDIENCE)
                .withProperty("AUTH_APPROVED_USERS", OJPC + ":" + OJPC_USER));
        var decoder = new EntraJwtDecoder(settings, tenant -> EntraJwtDecoder.decoderForTenant(tenant,
                URI.create("http://127.0.0.1:" + JWKS.getAddress().getPort() + "/" + path)));
        assertThrows(JwtException.class, () -> decoder.decode(token(b -> {})));
    }

    @Test
    void approvedRequestsReachRealSubmissionControllers() throws Exception {
        String bearer = "Bearer " + token(b -> {});
        // Invalid bodies now reach domain validation (400), rather than authentication (401/403).
        mvc.perform(post("/api/forms").header("Authorization", bearer)
                        .contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isBadRequest());
        mvc.perform(multipart("/api/upload").file(new MockMultipartFile(
                                "file", "synthetic.txt", "text/plain", new byte[] {1}))
                        .header("Authorization", bearer))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/pdf-demo/municipal").header("Authorization", bearer))
                .andExpect(status().isOk()).andExpect(content().contentType(MediaType.APPLICATION_PDF));
    }

    private static JWTClaimsSet.Builder claims() {
        Instant now = Instant.now();
        return new JWTClaimsSet.Builder().issuer(EntraSettings.issuer(OJPC)).audience(AUDIENCE)
                .subject("synthetic-subject").claim("tid", OJPC).claim("oid", OJPC_USER)
                .claim("azp", SPA).claim("ver", "2.0").claim("scp", "access_as_user")
                .issueTime(Date.from(now.minusSeconds(5))).notBeforeTime(Date.from(now.minusSeconds(5)))
                .expirationTime(Date.from(now.plusSeconds(600)));
    }

    private static String token(Consumer<JWTClaimsSet.Builder> mutation) {
        var builder = claims();
        mutation.accept(builder);
        return sign(builder.build(), KEY);
    }

    private static String sign(JWTClaimsSet claims, RSAKey key) {
        try {
            SignedJWT jwt = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID("synthetic-key").build(), claims);
            jwt.sign(new RSASSASigner(key));
            return jwt.serialize();
        } catch (JOSEException exception) { throw new IllegalStateException(exception); }
    }

    private static RSAKey key() {
        try { return new RSAKeyGenerator(2048).keyID("synthetic-key").generate(); }
        catch (JOSEException exception) { throw new IllegalStateException(exception); }
    }

    private static HttpServer startKeys() {
        try {
            HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/", exchange -> {
                Map<String, Object> jwk = new java.util.HashMap<>(KEY.toPublicJWK().toJSONObject());
                String path = exchange.getRequestURI().getPath();
                // The common Microsoft key template is accepted for either of our explicitly trusted tenants.
                jwk.put("issuer", "https://login.microsoftonline.com/{tenantid}/v2.0");
                if (path.equals("/wrong-key-issuer")) jwk.put("issuer", EntraSettings.issuer(OSU));
                if (path.equals("/missing-key-issuer")) jwk.remove("issuer");
                if (path.equals("/encryption-key")) jwk.put("use", "enc");
                byte[] body = JSONObjectUtils.toJSONString(Map.of("keys", java.util.List.of(jwk)))
                        .getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(200, body.length);
                try (var output = exchange.getResponseBody()) { output.write(body); }
            });
            server.start();
            return server;
        } catch (java.io.IOException exception) { throw new IllegalStateException(exception); }
    }
}
