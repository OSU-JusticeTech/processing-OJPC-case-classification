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
        "AUTH_MODE=entra",
        "AUTH_OJPC_TENANT_ID=11111111-1111-4111-8111-111111111111",
        "AUTH_OSU_TENANT_ID=22222222-2222-4222-8222-222222222222",
        "SUBMISSION_API_AUDIENCE=33333333-3333-4333-8333-333333333333",
        "AUTH_SPA_CLIENT_ID=44444444-4444-4444-8444-444444444444",
        "AUTH_REQUIRED_SCOPE=access_as_user",
        "AUTH_APPROVED_PERSONAL_USERS=9188040d-6c67-4c5b-b112-36a304b66dad:99999999-9999-4999-8999-999999999999",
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
    private static final String PERSONAL_USER = "99999999-9999-4999-8999-999999999999";
    private static final RSAKey KEY = key();
    private static final RSAKey PERSONAL_KEY = key("personal-key");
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
            return new EntraJwtDecoder(settings,
                    URI.create("http://127.0.0.1:" + JWKS.getAddress().getPort() + "/common"));
        }
    }

    static Stream<Arguments> organizationUsers() {
        return Stream.of(OJPC, OSU).flatMap(tenant -> Stream.of(OJPC_USER, OSU_USER,
                        "77777777-7777-4777-8777-777777777777")
                .map(oid -> Arguments.of(tenant, oid)));
    }

    @ParameterizedTest
    @MethodSource("organizationUsers")
    void usersInEitherConfiguredOrganizationCanAuthenticateWithoutEnrollment(String tenant, String oid) throws Exception {
        mvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + token(b ->
                        b.claim("tid", tenant).issuer(EntraSettings.issuer(tenant)).claim("oid", oid))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.tid").value(tenant))
                .andExpect(jsonPath("$.oid").value(oid))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().doesNotExist("Set-Cookie"))
                .andExpect(result -> assertNull(result.getRequest().getSession(false)));
    }

    @ParameterizedTest
    @ValueSource(strings = {"external@ohiojpc.org", "external@osu.edu"})
    void domainLookingUsernameCannotAuthorizeAnotherOrganization(String username) throws Exception {
        String otherTenant = "88888888-8888-4888-8888-888888888888";
        mvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + token(b ->
                        b.claim("tid", otherTenant).issuer(EntraSettings.issuer(otherTenant))
                                .claim("preferred_username", username).claim("email", username))))
                .andExpect(status().isForbidden());
    }

    @ParameterizedTest
    @ValueSource(strings = {"88888888-8888-4888-8888-888888888888", "9188040d-6c67-4c5b-b112-36a304b66dad"})
    void unapprovedMicrosoftUsersCanOnlyDiscoverTheirOwnStableIdentity(String tenant) throws Exception {
        String bearer = "Bearer " + token(b -> b.claim("tid", tenant).issuer(EntraSettings.issuer(tenant))
                .claim("oid", OJPC_USER).claim("email", "claimed@ohiojpc.org"));
        mvc.perform(get("/api/auth/identity").header("Authorization", bearer))
                .andExpect(status().isOk()).andExpect(jsonPath("$.tid").value(tenant))
                .andExpect(jsonPath("$.oid").value(OJPC_USER)).andExpect(jsonPath("$.*").isArray())
                .andExpect(content().json("{\"tid\":\"" + tenant + "\",\"oid\":\"" + OJPC_USER + "\"}",
                        org.springframework.test.json.JsonCompareMode.STRICT))
                .andExpect(header().string("Cache-Control", "no-store"));
        for (String path : java.util.List.of("/api/auth/me", "/api/pdf-demo/municipal", "/api/cases",
                "/api/future-sensitive-endpoint", "/api/auth/identity/")) {
            mvc.perform(get(path).header("Authorization", bearer)).andExpect(status().isForbidden());
        }
        for (String path : java.util.List.of("/api/forms", "/api/cases/preview", "/api/auth/identity")) {
            mvc.perform(post(path).header("Authorization", bearer).contentType(MediaType.APPLICATION_JSON).content("{}"))
                    .andExpect(status().isForbidden());
        }
        mvc.perform(multipart("/api/upload").file(new MockMultipartFile("file", new byte[] {1}))
                        .header("Authorization", bearer)).andExpect(status().isForbidden());
    }

    @Test
    void approvedPersonalIdentityCanReachProtectedControllersAndIsScopedByTenant() throws Exception {
        String bearer = "Bearer " + token(b -> b.claim("tid", EntraSettings.PERSONAL_TENANT)
                .issuer(EntraSettings.issuer(EntraSettings.PERSONAL_TENANT)).claim("oid", PERSONAL_USER)
                .claim("roles", null));
        mvc.perform(get("/api/auth/me").header("Authorization", bearer)).andExpect(status().isOk())
                .andExpect(jsonPath("$.oid").value(PERSONAL_USER));
        mvc.perform(post("/api/forms").header("Authorization", bearer).contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isBadRequest());
        mvc.perform(multipart("/api/upload").file(new MockMultipartFile("file", "bad.txt", "text/plain", new byte[] {1}))
                        .header("Authorization", bearer)).andExpect(status().isBadRequest());
        mvc.perform(get("/api/pdf-demo/municipal").header("Authorization", bearer)).andExpect(status().isOk());
        String outside = "88888888-8888-4888-8888-888888888888";
        mvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + token(b -> b.claim("tid", outside)
                        .issuer(EntraSettings.issuer(outside)).claim("oid", PERSONAL_USER))))
                .andExpect(status().isForbidden());
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "unrelated_scope", "access_as_user.extra"})
    void exactDelegatedScopeIsRequired(String scope) throws Exception {
        mvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + token(b -> b.claim("scp", scope))))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.detail").value(
                        "Access restricted. Your account lacks the required permission for this application."));
        mvc.perform(get("/api/auth/identity").header("Authorization", "Bearer " + token(b -> b.claim("scp", scope))))
                .andExpect(status().isForbidden());
    }

    @Test
    void rolesDoNotReplaceTheDelegatedScope() throws Exception {
        mvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + token(b ->
                        b.claim("scp", null).claim("roles", java.util.List.of("access_as_user")))))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/auth/identity").header("Authorization", "Bearer " + token(b -> b.claim("scp", null))))
                .andExpect(status().isForbidden());
    }

    @ParameterizedTest
    @ValueSource(strings = {"staff", "attorney", "rule_editor", "admin"})
    void anyAssignedRoleCanUseTheForms(String role) throws Exception {
        mvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + token(b ->
                        b.claim("roles", java.util.List.of("unrelated", role)))))
                .andExpect(status().isOk());
    }

    static Stream<Arguments> tokensWithoutARole() {
        return Stream.of(Arguments.of("missing", token(b -> b.claim("roles", null))),
                Arguments.of("empty", token(b -> b.claim("roles", java.util.List.of()))),
                Arguments.of("unknown", token(b -> b.claim("roles", java.util.List.of("Admin", "owner")))),
                Arguments.of("not a list", token(b -> b.claim("roles", "admin"))));
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("tokensWithoutARole")
    void anOrganizationAccountWithoutARoleHasNoAccessButCanSeeItsIdentity(String reason, String bearer) throws Exception {
        mvc.perform(get("/api/auth/me").header("Authorization", "Bearer " + bearer)).andExpect(status().isForbidden());
        mvc.perform(post("/api/forms").header("Authorization", "Bearer " + bearer)
                        .contentType(MediaType.APPLICATION_JSON).content("{}")).andExpect(status().isForbidden());
        mvc.perform(get("/api/auth/identity").header("Authorization", "Bearer " + bearer)).andExpect(status().isOk());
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
                Arguments.of("non-UUID tid", token(b -> b.claim("tid", "https://attacker.example"))),
                Arguments.of("zero tid", token(b -> b.claim("tid", "00000000-0000-0000-0000-000000000000"))),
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
                Arguments.of("wrong identity type", token(b -> b.claim("idtyp", "unknown"))),
                Arguments.of("personal key cannot sign organizational token", sign(claims().build(), PERSONAL_KEY)),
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
        mvc.perform(get("/api/auth/identity").header("Authorization", "Bearer " + bearer))
                .andExpect(status().isUnauthorized());
    }

    @ParameterizedTest
    @ValueSource(strings = {"/api/auth/me", "/api/auth/identity", "/api/pdf-demo/common-pleas", "/api/pdf-demo/municipal",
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
                .withProperty("AUTH_SPA_CLIENT_ID", SPA).withProperty("SUBMISSION_API_AUDIENCE", AUDIENCE));
        var decoder = new EntraJwtDecoder(settings,
                URI.create("http://127.0.0.1:" + JWKS.getAddress().getPort() + "/" + path));
        assertThrows(JwtException.class, () -> decoder.decode(token(b -> {})));
    }

    @Test
    void authorizedOrganizationRequestsReachRealSubmissionControllers() throws Exception {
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
                .claim("roles", java.util.List.of("staff"))
                .claim("azp", SPA).claim("ver", "2.0").claim("scp", "access_as_user")
                .issueTime(Date.from(now.minusSeconds(5))).notBeforeTime(Date.from(now.minusSeconds(5)))
                .expirationTime(Date.from(now.plusSeconds(600)));
    }

    private static String token(Consumer<JWTClaimsSet.Builder> mutation) {
        var builder = claims();
        mutation.accept(builder);
        var claims = builder.build();
        return sign(claims, EntraSettings.PERSONAL_TENANT.equals(claims.getClaim("tid")) ? PERSONAL_KEY : KEY);
    }

    private static String sign(JWTClaimsSet claims, RSAKey key) {
        try {
            SignedJWT jwt = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(key.getKeyID()).build(), claims);
            jwt.sign(new RSASSASigner(key));
            return jwt.serialize();
        } catch (JOSEException exception) { throw new IllegalStateException(exception); }
    }

    private static RSAKey key() {
        return key("synthetic-key");
    }

    private static RSAKey key(String id) {
        try { return new RSAKeyGenerator(2048).keyID(id).generate(); }
        catch (JOSEException exception) { throw new IllegalStateException(exception); }
    }

    private static HttpServer startKeys() {
        try {
            HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
            server.createContext("/", exchange -> {
                Map<String, Object> jwk = new java.util.HashMap<>(KEY.toPublicJWK().toJSONObject());
                String path = exchange.getRequestURI().getPath();
                // Generic organizational and consumer-specific keys coexist in Microsoft's common JWKS.
                jwk.put("issuer", "https://login.microsoftonline.com/{tenantid}/v2.0");
                if (path.equals("/wrong-key-issuer")) jwk.put("issuer", EntraSettings.issuer(OSU));
                if (path.equals("/missing-key-issuer")) jwk.remove("issuer");
                if (path.equals("/encryption-key")) jwk.put("use", "enc");
                Map<String, Object> personal = new java.util.HashMap<>(PERSONAL_KEY.toPublicJWK().toJSONObject());
                personal.put("issuer", EntraSettings.issuer(EntraSettings.PERSONAL_TENANT));
                byte[] body = JSONObjectUtils.toJSONString(Map.of("keys", java.util.List.of(jwk, personal)))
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
