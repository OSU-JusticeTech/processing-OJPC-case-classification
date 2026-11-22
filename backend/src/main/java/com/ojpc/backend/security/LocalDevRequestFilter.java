package com.ojpc.backend.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.Collections;
import java.util.Locale;
import java.util.Set;

/** Checks socket metadata, never forwarded headers, before any dev endpoint or authentication step. */
final class LocalDevRequestFilter extends OncePerRequestFilter {
    private static final Set<String> LOOPBACK = Set.of("127.0.0.1", "::1", "0:0:0:0:0:0:0:1");
    private final LocalDevSettings settings;

    LocalDevRequestFilter(LocalDevSettings settings) { this.settings = settings; }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        boolean forwarded = Collections.list(request.getHeaderNames()).stream().map(name -> name.toLowerCase(Locale.ROOT))
                .anyMatch(name -> name.equals("forwarded") || name.startsWith("x-forwarded-"));
        String host = request.getHeader("Host");
        if (!LOOPBACK.contains(request.getRemoteAddr()) || !LOOPBACK.contains(request.getLocalAddr())
                || !("localhost:8080".equals(host) || "127.0.0.1:8080".equals(host))
                || !"http://localhost:5173".equals(request.getHeader("Origin"))
                || !settings.matchesHeader(request.getHeader("X-OJPC-Local-Dev")) || forwarded) {
            response.setStatus(403);
            response.setContentType("application/problem+json");
            response.setHeader("Cache-Control", "no-store");
            response.getWriter().write("{\"status\":403,\"detail\":\"Local development access is restricted to the dedicated loopback app.\"}");
            return;
        }
        chain.doFilter(request, response);
    }
}
