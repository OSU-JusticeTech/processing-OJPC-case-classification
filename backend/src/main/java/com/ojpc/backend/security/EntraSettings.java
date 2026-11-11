package com.ojpc.backend.security;

import org.springframework.core.env.Environment;

import java.net.URI;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/** Server-owned authorization policy. Invalid or incomplete configuration denies access. */
public record EntraSettings(
        boolean configured, Set<String> tenantIds, String audience, String spaClientId,
        String requiredScope, Set<String> approvedUsers, List<String> corsOrigins) {

    private static final Pattern UUID = Pattern.compile(
            "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");

    public static EntraSettings from(Environment environment) {
        try {
            String ojpc = uuid(value(environment, "AUTH_OJPC_TENANT_ID"));
            String osu = uuid(value(environment, "AUTH_OSU_TENANT_ID"));
            Set<String> tenants = Set.of(ojpc, osu);
            String audience = uuid(value(environment, "SUBMISSION_API_AUDIENCE"));
            String spa = uuid(value(environment, "AUTH_SPA_CLIENT_ID"));
            if (audience.equals(spa)) throw new IllegalArgumentException("Use separate SPA and API registrations.");
            if (audience.equals("00000003-0000-0000-c000-000000000000")) {
                throw new IllegalArgumentException("Microsoft Graph is not this API.");
            }
            String scope = environment.getProperty("AUTH_REQUIRED_SCOPE", "access_as_user").trim();
            if (!scope.matches("[A-Za-z][A-Za-z0-9_.-]*")) throw new IllegalArgumentException("Invalid scope.");
            Set<String> users = Arrays.stream(value(environment, "AUTH_APPROVED_USERS").split(",", -1))
                    .map(String::trim)
                    .map(pair -> {
                        String[] parts = pair.split(":", -1);
                        if (parts.length != 2) throw new IllegalArgumentException("Invalid approved identity.");
                        String tenant = uuid(parts[0]);
                        if (!tenants.contains(tenant)) throw new IllegalArgumentException("Untrusted tenant.");
                        return tenant + ":" + uuid(parts[1]);
                    }).collect(Collectors.toUnmodifiableSet());
            String origins = environment.getProperty("AUTH_CORS_ORIGINS", "").trim();
            List<String> cors = origins.isEmpty() ? List.of() : Arrays.stream(origins.split(",", -1))
                    .map(String::trim).map(EntraSettings::origin).toList();
            return new EntraSettings(true, tenants, audience, spa, scope, users, cors);
        } catch (IllegalArgumentException exception) {
            return new EntraSettings(false, Set.of(), "", "", "", Set.of(), List.of());
        }
    }

    static String uuid(String value) {
        if (value == null || !UUID.matcher(value).matches()
                || "00000000-0000-0000-0000-000000000000".equals(value)) {
            throw new IllegalArgumentException("Invalid identity.");
        }
        return value.toLowerCase(Locale.ROOT);
    }

    private static String value(Environment environment, String name) {
        return environment.getProperty(name, "").trim();
    }

    private static String origin(String value) {
        URI uri = URI.create(value);
        boolean localHttp = "http".equals(uri.getScheme())
                && ("localhost".equals(uri.getHost()) || "127.0.0.1".equals(uri.getHost()));
        if (!("https".equals(uri.getScheme()) || localHttp) || uri.getHost() == null
                || uri.getUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null
                || (uri.getPath() != null && !uri.getPath().isEmpty()) || value.contains("*")) {
            throw new IllegalArgumentException("CORS origins must be exact origins.");
        }
        return value;
    }

    public boolean approved(String tenant, String objectId) {
        return configured && approvedUsers.contains(tenant + ":" + objectId);
    }

    public static String issuer(String tenant) {
        return "https://login.microsoftonline.com/" + tenant + "/v2.0";
    }
}
