package com.ojpc.backend.security;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.KeySourceException;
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
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;

import java.net.URI;
import java.text.ParseException;
import java.time.Duration;
import java.time.Instant;

/** Authenticates Microsoft users; the security filter separately authorizes protected records. */
public final class EntraJwtDecoder implements JwtDecoder {
    private static final URI MICROSOFT_KEYS = URI.create("https://login.microsoftonline.com/common/discovery/v2.0/keys");
    private final NimbusJwtDecoder decoder;

    public EntraJwtDecoder(EntraSettings settings) {
        this(settings, MICROSOFT_KEYS);
    }

    // Tests can supply synthetic JWKS; production never accepts token-supplied network locations.
    EntraJwtDecoder(EntraSettings settings, URI keyUri) {
        if (!settings.configured()) {
            decoder = null;
            return;
        }
        var keys = new MicrosoftJwksRetriever(keyUri);
        var selector = new JWSVerificationKeySelector<>(JWSAlgorithm.RS256, keys);
        var processor = new DefaultJWTProcessor<SecurityContext>();
        processor.setJWTClaimsSetAwareJWSKeySelector((header, claims, context) -> {
            try {
                String tenant = claims.getStringClaim("tid");
                // Unverified claims only restrict key selection. They never select a URL or grant access.
                if (!JWSAlgorithm.RS256.equals(header.getAlgorithm()) || header.getKeyID() == null
                        || header.getKeyID().isBlank() || !EntraSettings.uuid(tenant).equals(tenant)
                        || !EntraSettings.issuer(tenant).equals(claims.getIssuer())) {
                    throw new KeySourceException("Invalid Microsoft issuer or signing key.");
                }
                return selector.selectJWSKeys(header, new MicrosoftJwksRetriever.IssuerContext(claims.getIssuer()));
            } catch (ParseException | IllegalArgumentException exception) {
                throw new KeySourceException("Invalid Microsoft identity claims.", exception);
            }
        });
        // Spring validates signed time and identity claims after Nimbus verifies the signature.
        processor.setJWTClaimsSetVerifier((claims, context) -> {});
        decoder = new NimbusJwtDecoder(processor);
        decoder.setJwtValidator(new DelegatingOAuth2TokenValidator<>(
                new JwtTimestampValidator(Duration.ofSeconds(30)), jwt -> validateClaims(jwt, settings)));
    }

    @Override
    public Jwt decode(String token) throws JwtException {
        if (decoder == null) throw new BadJwtException("Microsoft authentication is not configured.");
        try {
            return decoder.decode(token);
        } catch (JwtException | IllegalArgumentException exception) {
            // Key-selection failures are also invalid bearer credentials, never a servlet 500.
            throw new BadJwtException("Invalid Microsoft API access token.", exception);
        }
    }

    private OAuth2TokenValidatorResult validateClaims(Jwt jwt, EntraSettings settings) {
        try {
            String tenant = jwt.getClaimAsString("tid");
            boolean valid = EntraSettings.uuid(tenant).equals(tenant)
                    && EntraSettings.issuer(tenant).equals(jwt.getClaimAsString("iss"))
                    && EntraSettings.uuid(jwt.getClaimAsString("oid")).equals(jwt.getClaimAsString("oid"))
                    && java.util.List.of(settings.audience()).equals(jwt.getAudience())
                    && settings.spaClientId().equals(jwt.getClaimAsString("azp"))
                    && "2.0".equals(jwt.getClaimAsString("ver"))
                    && jwt.getExpiresAt() != null && jwt.getNotBefore() != null && jwt.getIssuedAt() != null
                    && jwt.getExpiresAt().isAfter(Instant.now().minusSeconds(30))
                    && !jwt.getIssuedAt().isAfter(Instant.now().plusSeconds(30))
                    && !jwt.getNotBefore().isAfter(jwt.getExpiresAt())
                    && jwt.getIssuedAt().isBefore(jwt.getExpiresAt())
                    && (!jwt.hasClaim("scp") || jwt.getClaims().get("scp") instanceof String)
                    && (!jwt.hasClaim("idtyp") || "user".equals(jwt.getClaimAsString("idtyp")));
            if (valid) return OAuth2TokenValidatorResult.success();
        } catch (IllegalArgumentException exception) {
            // Invalid typed claims are authentication failures, never server errors.
        }
        return OAuth2TokenValidatorResult.failure(new OAuth2Error("invalid_token", "Invalid API access token.", null));
    }
}
