package com.ojpc.backend.controller;

import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.security.oauth2.server.resource.authentication.BearerTokenAuthentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
public class AuthController {
    /** Enrollment discovery only: this does not prove authorization for client records. */
    @GetMapping("/api/auth/identity")
    public ResponseEntity<Map<String, Object>> identity(Authentication authentication) {
        Map<String, Object> claims = authentication instanceof JwtAuthenticationToken jwt
                ? jwt.getToken().getClaims() : ((BearerTokenAuthentication) authentication).getTokenAttributes();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of(
                "tid", claims.get("tid"), "oid", claims.get("oid")));
    }

    @GetMapping("/api/auth/me")
    public ResponseEntity<Map<String, Object>> me(Authentication authentication) {
        if (authentication instanceof JwtAuthenticationToken token) {
            var jwt = token.getToken();
            return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of(
                    "tid", jwt.getClaimAsString("tid"), "oid", jwt.getClaimAsString("oid")));
        }
        var token = (BearerTokenAuthentication) authentication;
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(token.getTokenAttributes());
    }
}
