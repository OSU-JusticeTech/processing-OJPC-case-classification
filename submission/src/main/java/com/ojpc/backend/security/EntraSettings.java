package com.ojpc.backend.security;

import org.springframework.core.env.Environment;

import java.net.URI;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;

/** Server-owned authorization policy. Invalid or incomplete configuration denies access. */
public record EntraSettings(
        boolean configured, Set<String> tenantIds, String audience, String spaClientId,
        String requiredScope, List<String> corsOrigins, Set<String> approvedPersonalUsers) {

    public static final String PERSONAL_TENANT = "9188040d-6c67-4c5b-b112-36a304b66dad";

    private static final Pattern UUID = Pattern.compile(
            "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}");

    public static EntraSettings from(Environment environment) {
        try {
            String ojpc = uuid(value(environment, "AUTH_OJPC_TENANT_ID"));
            String osu = uuid(value(environment, "AUTH_OSU_TENANT_ID"));
            Set<String> tenants = Set.of(ojpc, osu);
            if (tenants.contains(PERSONAL_TENANT)) {
                throw new IllegalArgumentException("The consumer directory cannot be an approved organization.");
            }
            String audience = uuid(value(environment, "SUBMISSION_API_AUDIENCE"));
            String spa = uuid(value(environment, "AUTH_SPA_CLIENT_ID"));
            if (audience.equals(spa)) throw new IllegalArgumentException("Use separate SPA and API registrations.");
            if (audience.equals("00000003-0000-0000-c000-000000000000")) {
                throw new IllegalArgumentException("Microsoft Graph is not this API.");
            }
            String scope = environment.getProperty("AUTH_REQUIRED_SCOPE", "access_as_user").trim();
            if (!scope.matches("[A-Za-z][A-Za-z0-9_.-]*")) throw new IllegalArgumentException("Invalid scope.");
            String origins = environment.getProperty("AUTH_CORS_ORIGINS", "").trim();
            List<String> cors = origins.isEmpty() ? List.of() : Arrays.stream(origins.split(",", -1))
                    .map(String::trim).map(EntraSettings::origin).toList();
            String personal = environment.getProperty("AUTH_APPROVED_PERSONAL_USERS", "").trim();
            Set<String> approved = new java.util.HashSet<>();
            if (!personal.isEmpty()) {
                for (String entry : personal.split(",", -1)) {
                    String[] pair = entry.trim().split(":", -1);
                    if (pair.length != 2 || !PERSONAL_TENANT.equals(uuid(pair[0].trim()))) {
                        throw new IllegalArgumentException("Approve only stable personal Microsoft identities.");
                    }
                    approved.add(PERSONAL_TENANT + ":" + uuid(pair[1].trim()));
                }
            }
            return new EntraSettings(true, tenants, audience, spa, scope, cors, Set.copyOf(approved));
        } catch (IllegalArgumentException exception) {
            return new EntraSettings(false, Set.of(), "", "", "", List.of(), Set.of());
        }
    }

    /** App role values a Microsoft administrator can assign. Mirrors processing/src/api/roles.py. */
    static final Set<String> ROLES = Set.of("staff", "attorney", "rule_editor", "admin");

    /**
     * Every role may use the forms, so any one of them is enough here. A personal account has no
     * directory administrator to assign one, so its approval by ID stands in for the staff role.
     */
    public boolean authorized(String tenant, String user, Object roles) {
        boolean hasRole = roles instanceof java.util.Collection<?> values
                && values.stream().anyMatch(role -> role instanceof String name && ROLES.contains(name));
        return configured && ((tenantIds.contains(tenant) && hasRole)
                || (PERSONAL_TENANT.equals(tenant) && approvedPersonalUsers.contains(tenant + ":" + user)));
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

    public static String issuer(String tenant) {
        return "https://login.microsoftonline.com/" + tenant + "/v2.0";
    }
}
