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
    private record Profile(String id, String name, String role, String tid, String oid) {}

    private static final String OJPC = "11111111-1111-4111-8111-111111111111";
    private static final String OSU = "22222222-2222-4222-8222-222222222222";
    /** One profile per role, matching processing/src/api/dev_auth.py. */
    private static final List<Profile> PROFILES = List.of(
            new Profile("osu-developer", "Synthetic OSU Developer", "admin", OSU, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
            new Profile("ojpc-staff", "Synthetic OJPC Staff", "staff", OJPC, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"),
            new Profile("ojpc-attorney", "Synthetic OJPC Attorney", "attorney", OJPC, "cccccccc-cccc-4ccc-8ccc-cccccccccccc"),
            new Profile("ojpc-rule-editor", "Synthetic OJPC Rule Editor", "rule_editor", OJPC, "dddddddd-dddd-4ddd-8ddd-dddddddddddd"));

    public static List<Map<String, String>> profiles() {
        return PROFILES.stream().map(profile -> Map.of("id", profile.id(), "name", profile.name())).toList();
    }

    public Login login(String profile) {
        if (!settings.enabled()) throw new IllegalStateException("Local dev mode is disabled.");
        Profile chosen = PROFILES.stream().filter(candidate -> candidate.id().equals(profile)).findFirst()
                .orElseThrow(() -> new IllegalArgumentException("Choose a listed synthetic profile."));
        long now = clock.instant().getEpochSecond();
        sessions.entrySet().removeIf(entry -> entry.getValue().expiresAt() <= now);
        Map<String, Object> user = Map.of(
                "tid", chosen.tid(), "oid", chosen.oid(), "name", chosen.name(),
                "email", chosen.id() + "@example.invalid", "roles", List.of(chosen.role()),
                "permissions", List.of("submission:upload", "submission:pdf"));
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
