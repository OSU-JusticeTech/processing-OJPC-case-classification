package com.ojpc.backend.controller;

import com.ojpc.backend.security.LocalDevDataPolicy;
import com.ojpc.backend.security.LocalDevSessions;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.oauth2.server.resource.authentication.BearerTokenAuthentication;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.JsonNode;

import java.io.IOException;
import java.util.Map;

@RestController
@RequestMapping("/api/auth/dev")
@ConditionalOnProperty(name = "AUTH_MODE", havingValue = "dev")
public class LocalDevAuthController {
    private final LocalDevSessions sessions;
    private final LocalDevDataPolicy data;
    public LocalDevAuthController(LocalDevSessions sessions, LocalDevDataPolicy data) {
        this.sessions = sessions;
        this.data = data;
    }

    @GetMapping
    public ResponseEntity<Map<String, Object>> profiles() {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .body(Map.of("mode", "dev", "profiles", LocalDevSessions.profiles()));
    }

    @PostMapping("/login")
    public ResponseEntity<LocalDevSessions.Login> login(@RequestBody JsonNode body) {
        if (!body.isObject() || body.size() != 1 || !body.path("profile").isString()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a listed synthetic profile; additional fields are not accepted.");
        }
        try {
            return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(sessions.login(body.path("profile").asText()));
        } catch (IllegalArgumentException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Choose a listed synthetic profile.");
        }
    }

    @PostMapping("/logout")
    public ResponseEntity<Void> logout(BearerTokenAuthentication authentication) {
        sessions.logout(authentication.getToken().getTokenValue());
        return ResponseEntity.noContent().cacheControl(CacheControl.noStore()).build();
    }

    @GetMapping("/sample")
    public ResponseEntity<byte[]> sample() throws IOException {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
                .header("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
                .header("Content-Disposition", "attachment; filename=synthetic-local-dev-chs.xlsx").body(data.sample());
    }
}
