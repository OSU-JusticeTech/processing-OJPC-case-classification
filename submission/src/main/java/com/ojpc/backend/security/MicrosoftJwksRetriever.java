package com.ojpc.backend.security;

import com.nimbusds.jose.KeySourceException;
import com.nimbusds.jose.jwk.JWK;
import com.nimbusds.jose.jwk.JWKSelector;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.source.JWKSource;
import com.nimbusds.jose.proc.SecurityContext;
import com.nimbusds.jose.util.DefaultResourceRetriever;
import com.nimbusds.jose.util.JSONObjectUtils;
import com.nimbusds.jose.util.ResourceRetriever;

import java.io.IOException;
import java.net.URI;
import java.text.ParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.LongSupplier;

/** One bounded common-key cache; issuer metadata remains attached to the actual signing key. */
final class MicrosoftJwksRetriever implements JWKSource<MicrosoftJwksRetriever.IssuerContext> {
    static final String ISSUER_TEMPLATE = "https://login.microsoftonline.com/{tenantid}/v2.0";
    private static final long CACHE_MILLIS = 300_000;
    private static final long REFRESH_COOLDOWN_MILLIS = 30_000;
    record IssuerContext(String issuer) implements SecurityContext {}
    private record BoundKey(JWK key, String issuer) {}

    private final URI endpoint;
    private final ResourceRetriever http;
    private final LongSupplier now;
    private List<BoundKey> cached = List.of();
    private long expiresAt;
    private long refreshAfter;

    MicrosoftJwksRetriever(URI endpoint) {
        this(endpoint, new DefaultResourceRetriever(5000, 5000, 1024 * 1024), System::currentTimeMillis);
    }

    MicrosoftJwksRetriever(URI endpoint, ResourceRetriever http, LongSupplier now) {
        this.endpoint = endpoint;
        this.http = http;
        this.now = now;
    }

    @Override
    public synchronized List<JWK> get(JWKSelector selector, IssuerContext context) throws KeySourceException {
        if (context == null) throw new KeySourceException("A validated issuer shape is required.");
        long time = now.getAsLong();
        if (time >= expiresAt || cached.isEmpty()) refresh(time);
        List<JWK> matching = select(selector, context.issuer());
        // Unknown keys can trigger rotation refresh, but arbitrary tenants/kids cannot create cache entries
        // or cause more than one network fetch per cooldown. Expired keys are never used on fetch failure.
        if (matching.isEmpty() && time >= refreshAfter) {
            refresh(time);
            matching = select(selector, context.issuer());
        }
        return matching;
    }

    private List<JWK> select(JWKSelector selector, String issuer) {
        List<JWK> keys = cached.stream()
                .filter(bound -> bound.issuer().equals(issuer) || ISSUER_TEMPLATE.equals(bound.issuer()))
                .map(BoundKey::key).toList();
        return selector.select(new JWKSet(keys));
    }

    private void refresh(long time) throws KeySourceException {
        if (time < refreshAfter) throw new KeySourceException("Microsoft signing-key refresh is temporarily limited.");
        refreshAfter = time + REFRESH_COOLDOWN_MILLIS;
        try {
            Map<String, Object>[] keys = JSONObjectUtils.getJSONObjectArray(
                    JSONObjectUtils.parse(http.retrieveResource(endpoint.toURL()).getContent()), "keys");
            List<BoundKey> trusted = new ArrayList<>();
            if (keys != null) {
                for (Map<String, Object> key : keys) {
                    Object issuer = key.get("issuer");
                    Object operations = key.get("key_ops");
                    boolean signingKey = "RSA".equals(key.get("kty"))
                            && (key.get("use") == null || "sig".equals(key.get("use")))
                            && (key.get("alg") == null || "RS256".equals(key.get("alg")))
                            && (!key.containsKey("key_ops") || (operations instanceof List<?> list && list.contains("verify")));
                    if (issuer instanceof String value && validIssuer(value) && signingKey) {
                        JWK parsed = JWK.parse(key);
                        if (!parsed.isPrivate()) trusted.add(new BoundKey(parsed, value));
                    }
                }
            }
            if (trusted.isEmpty()) throw new IOException("No trusted Microsoft signing keys.");
            cached = List.copyOf(trusted);
            expiresAt = time + CACHE_MILLIS;
        } catch (IOException | ParseException exception) {
            throw new KeySourceException("Could not load trusted Microsoft signing keys.", exception);
        }
    }

    private static boolean validIssuer(String value) {
        if (ISSUER_TEMPLATE.equals(value)) return true;
        String prefix = "https://login.microsoftonline.com/";
        if (!value.startsWith(prefix) || !value.endsWith("/v2.0")) return false;
        try {
            String tenant = value.substring(prefix.length(), value.length() - "/v2.0".length());
            return EntraSettings.issuer(EntraSettings.uuid(tenant)).equals(value);
        } catch (IllegalArgumentException exception) {
            return false;
        }
    }
}
