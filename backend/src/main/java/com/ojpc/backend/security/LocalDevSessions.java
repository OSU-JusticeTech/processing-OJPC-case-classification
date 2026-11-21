package com.ojpc.backend.security;

import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.core.DefaultOAuth2AuthenticatedPrincipal;
import org.springframework.security.oauth2.core.OAuth2AuthenticatedPrincipal;
import org.springframework.security.oauth2.server.resource.introspection.BadOpaqueTokenException;
import org.springframework.security.oauth2.server.resource.introspection.OpaqueTokenIntrospector;

import java.security.SecureRandom;
import java.time.Clock;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/** Independent, short-lived Submission sessions containing only server-defined synthetic identities. */
public final class LocalDevSessions implements OpaqueTokenIntrospector {
    private static final long LIFETIME_SECONDS = 15 * 60;
    private final LocalDevSettings settings;
    private final Clock clock;
    private final SecureRandom random = new SecureRandom();
    private final Map<String, Session> sessions = new ConcurrentHashMap<>();

    public LocalDevSessions(LocalDevSettings settings) { this(settings, Clock.systemUTC()); }
    LocalDevSessions(LocalDevSettings settings, Clock clock) { this.settings = settings; this.clock = clock; }

    public record Login(String access_token, long expires_at, Map<String, Object> user) {}
    private record Session(long expiresAt, Map<String, Object> user) {}

    public static List<Map<String, String>> profiles() {
        return List.of(Map.of("id", "osu-developer", "name", "Synthetic OSU Developer"),
                Map.of("id", "ojpc-staff", "name", "Synthetic OJPC Staff"));
    }

    public Login login(String profile) {
        if (!settings.enabled()) throw new IllegalStateException("Local dev mode is disabled.");
        boolean osu = "osu-developer".equals(profile);
        if (!osu && !"ojpc-staff".equals(profile)) throw new IllegalArgumentException("Choose a listed synthetic profile.");
        long now = clock.instant().getEpochSecond();
        sessions.entrySet().removeIf(entry -> entry.getValue().expiresAt() <= now);
        Map<String, Object> user = Map.of(
                "tid", osu ? "22222222-2222-4222-8222-222222222222" : "11111111-1111-4111-8111-111111111111",
                "oid", osu ? "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" : "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
                "name", osu ? "Synthetic OSU Developer" : "Synthetic OJPC Staff",
                "email", profile + "@example.invalid", "roles", List.of(profile),
                // Mirror Processing permissions used by the SPA intersection in
                // frontend/src/api/devAuth.js (e.g. eligibility:override, rules:write).
                "permissions", osu
                        ? List.of(
                                "processing:read", "processing:write", "rules:read", "rules:write",
                                "eligibility:override", "submission:upload", "submission:pdf")
                        : List.of(
                                "processing:read", "processing:write", "rules:read",
                                "eligibility:override", "submission:upload", "submission:pdf"));
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        long expires = now + LIFETIME_SECONDS;
        sessions.put(token, new Session(expires, user));
        return new Login(token, expires, user);
    }

    @Override
    public OAuth2AuthenticatedPrincipal introspect(String token) {
        Session session = settings.enabled() ? sessions.get(token) : null;
        if (session == null || session.expiresAt() <= clock.instant().getEpochSecond()) {
            sessions.remove(token);
            throw new BadOpaqueTokenException("Local development session is missing or expired.");
        }
        String identity = session.user().get("tid") + ":" + session.user().get("oid");
        return new DefaultOAuth2AuthenticatedPrincipal(identity, session.user(), List.of(
                new SimpleGrantedAuthority("submission:upload"), new SimpleGrantedAuthority("submission:pdf")));
    }

    public void logout(String token) { sessions.remove(token); }
}
