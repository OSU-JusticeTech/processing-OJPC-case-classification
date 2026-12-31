package com.ojpc.backend.security;

import org.apache.catalina.connector.Connector;
import org.springframework.boot.tomcat.TomcatWebServer;
import org.springframework.boot.tomcat.servlet.TomcatServletWebServerFactory;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.boot.web.server.context.WebServerInitializedEvent;
import org.springframework.context.ApplicationListener;
import org.springframework.core.Ordered;

import java.net.InetAddress;

/** Verifies actual connectors as well as properties, so a factory override cannot expose dev mode. */
final class LocalDevBindingVerifier implements WebServerFactoryCustomizer<TomcatServletWebServerFactory>,
        ApplicationListener<WebServerInitializedEvent>, Ordered {
    private final LocalDevSettings settings;
    LocalDevBindingVerifier(LocalDevSettings settings) { this.settings = settings; }

    @Override public int getOrder() { return Ordered.LOWEST_PRECEDENCE; }

    @Override
    public void customize(TomcatServletWebServerFactory factory) {
        if (!settings.enabled()) return;
        factory.addConnectorCustomizers(connector -> connector.addLifecycleListener(event -> {
            if ("before_init".equals(event.getType())) {
                if (!factory.getAdditionalConnectors().isEmpty()) {
                    throw new IllegalStateException("Additional connectors are forbidden in local dev mode.");
                }
                check(connector);
            }
        }));
    }

    @Override
    public void onApplicationEvent(WebServerInitializedEvent event) {
        if (!settings.enabled()) return;
        try {
            if (!(event.getWebServer() instanceof TomcatWebServer server)) {
                throw new IllegalStateException("Local dev requires the verified loopback Tomcat server.");
            }
            Connector[] connectors = server.getTomcat().getService().findConnectors();
            if (connectors.length != 1) throw new IllegalStateException("Additional connectors are forbidden in local dev mode.");
            check(connectors[0]);
            if (connectors[0].getLocalPort() != 8080) throw new IllegalStateException("Local dev must bind port 8080.");
        } catch (RuntimeException exception) {
            event.getWebServer().stop();
            throw exception;
        }
    }

    static void check(Connector connector) {
        Object address = connector.getProperty("address");
        String host = address instanceof InetAddress inet ? inet.getHostAddress() : String.valueOf(address);
        if (!"127.0.0.1".equals(host) || connector.getPort() != 8080 || connector.getSecure()) {
            throw new IllegalStateException("Local dev connector must bind only 127.0.0.1:8080.");
        }
    }
}
