package com.ojpc.backend.security;

import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.KeySourceException;
import com.nimbusds.jose.jwk.JWKMatcher;
import com.nimbusds.jose.jwk.JWKSelector;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jose.util.JSONObjectUtils;
import com.nimbusds.jose.util.Resource;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.net.URI;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;

class MicrosoftJwksRetrieverTests {
    private static final RSAKey ORGANIZATION = key("shared-kid");
    private static final RSAKey PERSONAL = key("shared-kid");
    private static final String OJPC = "11111111-1111-4111-8111-111111111111";
    private static final URI ENDPOINT = URI.create("https://login.microsoftonline.com/common/discovery/v2.0/keys");

    @Test
    void sameKidKeysKeepTheirOwnIssuerBindingAcrossCachedInterleavedUsers() throws Exception {
        AtomicInteger fetches = new AtomicInteger();
        var source = new MicrosoftJwksRetriever(ENDPOINT, url -> {
            fetches.incrementAndGet();
            return document(List.of(bound(ORGANIZATION, EntraSettings.issuer(OJPC)),
                    bound(PERSONAL, EntraSettings.issuer(EntraSettings.PERSONAL_TENANT))));
        }, () -> 1_000L);
        for (int i = 0; i < 3; i++) {
            assertEquals(List.of(PERSONAL.toPublicJWK()), source.get(selector("shared-kid"), issuer(EntraSettings.PERSONAL_TENANT)));
            assertEquals(List.of(ORGANIZATION.toPublicJWK()), source.get(selector("shared-kid"), issuer(OJPC)));
        }
        assertTrue(source.get(selector("shared-kid"), issuer("22222222-2222-4222-8222-222222222222")).isEmpty());
        assertEquals(1, fetches.get());
    }

    @Test
    void manyTenantsShareOneBoundedCacheAndUnknownKeysHaveARefreshCooldown() throws Exception {
        AtomicLong now = new AtomicLong(1_000);
        AtomicInteger fetches = new AtomicInteger();
        AtomicReference<Resource> response = new AtomicReference<>(document(List.of(
                bound(ORGANIZATION, MicrosoftJwksRetriever.ISSUER_TEMPLATE))));
        var source = new MicrosoftJwksRetriever(ENDPOINT, url -> {
            assertEquals(ENDPOINT.toString(), url.toString());
            fetches.incrementAndGet();
            return response.get();
        }, now::get);
        for (int i = 1; i <= 100; i++) {
            String tenant = "11111111-1111-4111-8111-" + String.format("%012x", i);
            assertEquals(1, source.get(selector("shared-kid"), issuer(tenant)).size());
            assertTrue(source.get(selector("unknown-" + i), issuer(tenant)).isEmpty());
        }
        assertEquals(1, fetches.get());
        var rotated = key("rotated-kid");
        response.set(document(List.of(bound(rotated, MicrosoftJwksRetriever.ISSUER_TEMPLATE))));
        now.addAndGet(30_000);
        assertEquals(List.of(rotated.toPublicJWK()), source.get(selector("rotated-kid"), issuer(OJPC)));
        assertEquals(2, fetches.get());
        assertTrue(source.get(selector("shared-kid"), issuer(OJPC)).isEmpty());
        assertEquals(2, fetches.get());
    }

    @Test
    void expiredCacheIsNotUsedWhenMicrosoftKeyRefreshFails() throws Exception {
        AtomicLong now = new AtomicLong(1_000);
        AtomicInteger fetches = new AtomicInteger();
        var source = new MicrosoftJwksRetriever(ENDPOINT, url -> {
            if (fetches.incrementAndGet() > 1) throw new IOException("Synthetic network failure");
            return document(List.of(bound(ORGANIZATION, MicrosoftJwksRetriever.ISSUER_TEMPLATE)));
        }, now::get);
        assertEquals(1, source.get(selector("shared-kid"), issuer(OJPC)).size());
        now.addAndGet(300_000);
        assertThrows(KeySourceException.class, () -> source.get(selector("shared-kid"), issuer(OJPC)));
        assertThrows(KeySourceException.class, () -> source.get(selector("shared-kid"), issuer(OJPC)));
        assertEquals(2, fetches.get());
    }

    @Test
    void keyOperationsIfPresentMustPermitVerification() {
        for (Object operations : new Object[] {null, "verify", List.of(), List.of("sign")}) {
            var key = bound(ORGANIZATION, MicrosoftJwksRetriever.ISSUER_TEMPLATE);
            key.put("key_ops", operations);
            var source = new MicrosoftJwksRetriever(ENDPOINT, url -> document(List.of(key)), () -> 1_000L);
            assertThrows(KeySourceException.class, () -> source.get(selector("shared-kid"), issuer(OJPC)));
        }
    }

    private static MicrosoftJwksRetriever.IssuerContext issuer(String tenant) {
        return new MicrosoftJwksRetriever.IssuerContext(EntraSettings.issuer(tenant));
    }

    private static JWKSelector selector(String kid) {
        return new JWKSelector(JWKMatcher.forJWSHeader(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID(kid).build()));
    }

    private static Map<String, Object> bound(RSAKey key, String issuer) {
        var value = new HashMap<>(key.toPublicJWK().toJSONObject());
        value.put("issuer", issuer);
        return value;
    }

    private static Resource document(List<Map<String, Object>> keys) {
        return new Resource(JSONObjectUtils.toJSONString(Map.of("keys", keys)), "application/json");
    }

    private static RSAKey key(String id) {
        try { return new RSAKeyGenerator(2048).keyID(id).generate(); }
        catch (JOSEException exception) { throw new IllegalStateException(exception); }
    }
}
