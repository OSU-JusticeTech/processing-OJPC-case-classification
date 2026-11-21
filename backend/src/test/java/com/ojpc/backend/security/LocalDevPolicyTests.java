package com.ojpc.backend.security;

import org.apache.catalina.connector.Connector;
import org.apache.catalina.Lifecycle;
import org.apache.catalina.LifecycleEvent;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.tomcat.servlet.TomcatServletWebServerFactory;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.oauth2.server.resource.introspection.BadOpaqueTokenException;
import org.springframework.web.server.ResponseStatusException;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.concurrent.atomic.AtomicLong;

import static org.junit.jupiter.api.Assertions.*;

class LocalDevPolicyTests {
    static MockEnvironment dev() {
        var environment = new MockEnvironment().withProperty("AUTH_MODE", "dev").withProperty("APP_ENV", "development")
                .withProperty("server.address", "127.0.0.1").withProperty("server.port", "8080")
                .withProperty("OJPC_LOCAL_DEV_KEY", LocalDevSecurityTests.KEY);
        environment.setActiveProfiles("dev");
        return environment;
    }

    @Test void entraIsDefaultAndDevDoesNotExistWithoutItsExplicitSafetyConfiguration() {
        assertFalse(LocalDevSettings.from(new MockEnvironment()).enabled());
        assertThrows(IllegalStateException.class, () -> LocalDevSettings.from(new MockEnvironment().withProperty("AUTH_MODE", "unknown")));
        assertThrows(IllegalStateException.class, () -> LocalDevSettings.from(new MockEnvironment().withProperty("AUTH_MODE", "dev")));
        assertThrows(IllegalStateException.class, () -> new LocalDevSessions(LocalDevSettings.entra()).login("osu-developer"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"APP_ENV", "server.address", "server.port", "OJPC_LOCAL_DEV_KEY", "server.forward-headers-strategy"})
    void unsafeOrMissingConfigurationStopsStartup(String property) {
        assertThrows(IllegalStateException.class, () -> LocalDevSettings.from(dev().withProperty(property, "")));
        assertThrows(IllegalStateException.class, () -> LocalDevSettings.from(dev().withProperty(property, "production")));
    }

    @Test void productionProfilesAndNonLoopbackBindingsAreRejected() {
        for (String[] profiles : new String[][] {{}, {"prod"}, {"dev", "prod"}}) {
            var environment = dev();
            environment.setActiveProfiles(profiles);
            assertThrows(IllegalStateException.class, () -> LocalDevSettings.from(environment));
        }
        assertThrows(IllegalStateException.class, () -> LocalDevSettings.from(dev().withProperty("server.address", "0.0.0.0")));
        assertThrows(IllegalStateException.class, () -> LocalDevSettings.from(dev().withProperty("server.port", "9090")));
    }

    @Test void actualConnectorOverridesAndAdditionalConnectorsAreRejected() {
        var connector = new Connector();
        connector.setPort(8080);
        connector.setProperty("address", "127.0.0.1");
        assertDoesNotThrow(() -> LocalDevBindingVerifier.check(connector));
        connector.setProperty("address", "0.0.0.0");
        assertThrows(IllegalStateException.class, () -> LocalDevBindingVerifier.check(connector));
        connector.setProperty("address", "127.0.0.1");
        connector.setPort(9090);
        assertThrows(IllegalStateException.class, () -> LocalDevBindingVerifier.check(connector));

        var factory = new TomcatServletWebServerFactory();
        new LocalDevBindingVerifier(LocalDevSettings.from(dev())).customize(factory);
        var primary = new Connector();
        primary.setPort(8080);
        primary.setProperty("address", "127.0.0.1");
        factory.getConnectorCustomizers().forEach(customizer -> customizer.customize(primary));
        factory.addAdditionalConnectors(new Connector());
        assertThrows(IllegalStateException.class, () -> {
            for (var listener : primary.findLifecycleListeners()) {
                listener.lifecycleEvent(new LifecycleEvent(primary, Lifecycle.BEFORE_INIT_EVENT, null));
            }
        });
    }

    @Test void sessionsExpireRevokeAndNeverTransferBetweenApis() {
        AtomicLong epoch = new AtomicLong(1_800_000_000L);
        Clock clock = new Clock() {
            @Override public ZoneId getZone() { return ZoneOffset.UTC; }
            @Override public Clock withZone(ZoneId zone) { return this; }
            @Override public Instant instant() { return Instant.ofEpochSecond(epoch.get()); }
        };
        var settings = LocalDevSettings.from(dev());
        var first = new LocalDevSessions(settings, clock);
        var second = new LocalDevSessions(settings, clock);
        var login = first.login("osu-developer");
        assertEquals(epoch.get() + 900, login.expires_at());
        assertTrue(((java.util.List<?>) login.user().get("permissions")).contains("rules:write"));
        assertTrue(((java.util.List<?>) login.user().get("permissions")).contains("eligibility:override"));
        assertFalse(((java.util.List<?>) first.login("ojpc-staff").user().get("permissions")).contains("rules:write"));
        assertTrue(((java.util.List<?>) first.login("ojpc-staff").user().get("permissions")).contains("eligibility:override"));
        assertThrows(BadOpaqueTokenException.class, () -> second.introspect(login.access_token()));
        assertNotNull(first.introspect(login.access_token()));
        epoch.addAndGet(900);
        assertThrows(BadOpaqueTokenException.class, () -> first.introspect(login.access_token()));
        var next = first.login("ojpc-staff");
        first.logout(next.access_token());
        assertThrows(BadOpaqueTokenException.class, () -> first.introspect(next.access_token()));
    }

    @Test void workbookSignaturesAreBoundToTheCurrentRunAndEntraUploadsAreUnaffected() throws Exception {
        var current = new LocalDevDataPolicy(LocalDevSettings.from(dev()));
        var previous = new LocalDevDataPolicy(LocalDevSettings.from(dev().withProperty("OJPC_LOCAL_DEV_KEY", "ab".repeat(32))));
        assertThrows(ResponseStatusException.class, () -> current.checkedUpload(previous.sample()));
        byte[] workbook = current.checkedUpload(current.sample());
        assertArrayEquals(workbook, new LocalDevDataPolicy(LocalDevSettings.entra()).checkedUpload(workbook));
        assertArrayEquals(workbook, current.checkedUpload(current.sign(workbook)));
    }
}
