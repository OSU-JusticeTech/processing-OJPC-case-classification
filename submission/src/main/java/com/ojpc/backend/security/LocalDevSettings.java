package com.ojpc.backend.security;

import org.springframework.core.env.Environment;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;

/** Explicit local-only mode. Entra remains the default; unsafe dev settings stop startup. */
public final class LocalDevSettings {
    private final String key;

    private LocalDevSettings(String key) { this.key = key; }

    public static LocalDevSettings entra() { return new LocalDevSettings(null); }

    public static LocalDevSettings from(Environment environment) {
        String mode = environment.getProperty("AUTH_MODE", "entra");
        if ("entra".equals(mode)) return entra();
        if (!"dev".equals(mode)) throw new IllegalStateException("AUTH_MODE must be entra or dev.");
        String[] profiles = environment.getActiveProfiles();
        String key = environment.getProperty("OJPC_LOCAL_DEV_KEY", "");
        if (!"development".equals(environment.getProperty("APP_ENV"))
                || profiles.length != 1 || !"dev".equals(profiles[0])
                || !"127.0.0.1".equals(environment.getProperty("server.address"))
                || !"8080".equals(environment.getProperty("server.port", "8080"))
                || !"none".equals(environment.getProperty("server.forward-headers-strategy", "none"))
                || !key.matches("[0-9a-fA-F]{64}")) {
            throw new IllegalStateException("Local dev authentication requires the dedicated loopback development launcher.");
        }
        return new LocalDevSettings(key);
    }

    public boolean enabled() { return key != null; }

    public boolean matchesHeader(String candidate) {
        return enabled() && candidate != null && MessageDigest.isEqual(
                key.getBytes(StandardCharsets.US_ASCII), candidate.getBytes(StandardCharsets.US_ASCII));
    }

    byte[] signingKey() {
        if (!enabled()) throw new IllegalStateException("Local dev mode is disabled.");
        return HexFormat.of().parseHex(key);
    }
}
