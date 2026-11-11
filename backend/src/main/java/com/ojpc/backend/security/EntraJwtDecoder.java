package com.ojpc.backend.security;

import com.nimbusds.jwt.JWTParser;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.jwk.source.JWKSourceBuilder;
import com.nimbusds.jose.proc.JWSVerificationKeySelector;
import com.nimbusds.jose.proc.SecurityContext;
import com.nimbusds.jwt.proc.DefaultJWTProcessor;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.core.OAuth2Error;
import org.springframework.security.oauth2.core.OAuth2TokenValidatorResult;
import org.springframework.security.oauth2.jwt.BadJwtException;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.security.oauth2.jwt.JwtTimestampValidator;
import org.springframework.security.oauth2.jwt.JwtIssuerValidator;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;

import java.time.Duration;
import java.time.Instant;
import java.net.URI;
import java.util.HashMap;
import java.util.Map;
import java.util.function.Function;

/** Selects only preconfigured Microsoft issuers; all trust decisions follow signature validation. */
public final class EntraJwtDecoder implements JwtDecoder {
    private final Map<String, JwtDecoder> decoders;

    public EntraJwtDecoder(EntraSettings settings) {
        this(settings, tenant -> decoderForTenant(tenant, URI.create(
                "https://login.microsoftonline.com/" + tenant + "/discovery/v2.0/keys")));
    }

    static NimbusJwtDecoder decoderForTenant(String tenant, URI keyUri) {
        try {
            var source = JWKSourceBuilder.<SecurityContext>create(keyUri.toURL(),
                    new MicrosoftJwksRetriever(tenant)).build();
            var processor = new DefaultJWTProcessor<SecurityContext>();
            processor.setJWSKeySelector(new JWSVerificationKeySelector<>(JWSAlgorithm.RS256, source));
            // Spring's validator below owns time/issuer/required-claim validation after signature verification.
            processor.setJWTClaimsSetVerifier((claims, context) -> {});
            return new NimbusJwtDecoder(processor);
        } catch (java.net.MalformedURLException exception) {
            throw new IllegalArgumentException("Invalid signing key endpoint.", exception);
        }
    }

    // Package-private factory lets tests serve synthetic JWKS; production never accepts a caller's JWKS URL.
    EntraJwtDecoder(EntraSettings settings, Function<String, NimbusJwtDecoder> factory) {
        Map<String, JwtDecoder> configured = new HashMap<>();
        if (settings.configured()) {
            for (String tenant : settings.tenantIds()) {
                NimbusJwtDecoder decoder = factory.apply(tenant);
                decoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(
                        new JwtTimestampValidator(Duration.ofSeconds(30)),
                        new JwtIssuerValidator(EntraSettings.issuer(tenant)),
                        jwt -> validateClaims(jwt, tenant, settings)));
                configured.put(tenant, decoder);
            }
        }
        decoders = Map.copyOf(configured);
    }

    @Override
    public Jwt decode(String token) throws JwtException {
        try {
            // This claim is only a lookup key, never an authenticated identity or a network location.
            String tenant = JWTParser.parse(token).getJWTClaimsSet().getStringClaim("tid");
            JwtDecoder decoder = decoders.get(tenant);
            if (decoder == null) throw new BadJwtException("Untrusted tenant or authentication is not configured.");
            return decoder.decode(token);
        } catch (JwtException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new BadJwtException("Invalid access token.", exception);
        }
    }

    private OAuth2TokenValidatorResult validateClaims(Jwt jwt, String tenant, EntraSettings settings) {
        try {
            boolean valid = tenant.equals(jwt.getClaimAsString("tid"))
                    && EntraSettings.uuid(jwt.getClaimAsString("oid")).equals(jwt.getClaimAsString("oid"))
                    && jwt.getAudience().equals(java.util.List.of(settings.audience()))
                    && settings.spaClientId().equals(jwt.getClaimAsString("azp"))
                    && "2.0".equals(jwt.getClaimAsString("ver"))
                    && jwt.getExpiresAt() != null && jwt.getNotBefore() != null && jwt.getIssuedAt() != null
                    && jwt.getExpiresAt().isAfter(Instant.now().minusSeconds(30))
                    && !jwt.getIssuedAt().isAfter(Instant.now().plusSeconds(30))
                    && !jwt.getNotBefore().isAfter(jwt.getExpiresAt())
                    && jwt.getIssuedAt().isBefore(jwt.getExpiresAt())
                    && (!jwt.hasClaim("scp") || jwt.getClaims().get("scp") instanceof String)
                    && !"app".equals(jwt.getClaimAsString("idtyp"));
            if (valid) return OAuth2TokenValidatorResult.success();
        } catch (IllegalArgumentException exception) {
            // Invalid typed claims are authentication failures, never server errors.
        }
        return OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token", "Invalid API access token.", null));
    }
}
