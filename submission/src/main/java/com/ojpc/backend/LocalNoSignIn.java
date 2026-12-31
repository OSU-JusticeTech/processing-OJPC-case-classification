package com.ojpc.backend;

import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.context.annotation.Profile;
import org.springframework.stereotype.Component;

import java.lang.reflect.Proxy;
import java.time.Instant;
import java.util.function.Consumer;
import java.util.List;
import java.util.Map;

/**
 * Accepts any token, for testing on this computer only. local/start.sh turns it on.
 *
 * Reflection lets this one file compile on versions of the app from before
 * Microsoft sign-in too, which do not include Spring Security.
 */
@Component
@Profile("local-no-sign-in")
class LocalNoSignIn implements BeanPostProcessor {
    @Override
    public Object postProcessAfterInitialization(Object bean, String name) {
        if (!name.equals("submissionJwtDecoder")) return bean;
        try {
            Class<?> decoder = Class.forName("org.springframework.security.oauth2.jwt.JwtDecoder");
            return Proxy.newProxyInstance(decoder.getClassLoader(), new Class<?>[] {decoder},
                    (proxy, method, args) -> switch (method.getName()) {
                        case "decode" -> localUser((String) args[0]);
                        case "toString" -> "LocalNoSignIn";
                        case "hashCode" -> System.identityHashCode(proxy);
                        case "equals" -> proxy == args[0];
                        default -> throw new UnsupportedOperationException(method.getName());
                    });
        } catch (ClassNotFoundException exception) {
            throw new IllegalStateException(exception);
        }
    }

    private static Object localUser(String token) throws ReflectiveOperationException {
        Object builder = Class.forName("org.springframework.security.oauth2.jwt.Jwt")
                .getMethod("withTokenValue", String.class).invoke(null, token);
        Class<?> type = builder.getClass();
        type.getMethod("header", String.class, Object.class).invoke(builder, "alg", "none");
        Consumer<Map<String, Object>> claims = values -> values.putAll(Map.of(
                "tid", System.getenv("AUTH_OSU_TENANT_ID"),
                "oid", "99999999-9999-4999-8999-999999999999",
                "roles", List.of(System.getenv("OJPC_LOCAL_ROLE")),
                "scp", System.getenv("AUTH_REQUIRED_SCOPE"),
                "exp", Instant.now().plusSeconds(3600)));
        type.getMethod("claims", Consumer.class).invoke(builder, claims);
        return type.getMethod("build").invoke(builder);
    }
}
