package com.ojpc.backend.security;

import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

import java.io.IOException;
import java.util.Arrays;
import java.util.List;

@Configuration
public class SubmissionSecurity {
    @Bean
    EntraSettings entraSettings(Environment environment) {
        EntraSettings settings = EntraSettings.from(environment);
        if (!settings.configured()) {
            LoggerFactory.getLogger(SubmissionSecurity.class)
                    .warn("Submission authentication configuration is missing or invalid; protected requests will be denied.");
        }
        return settings;
    }

    @Bean
    JwtDecoder submissionJwtDecoder(EntraSettings settings) {
        return new EntraJwtDecoder(settings);
    }

    @Bean
    SecurityFilterChain submissionSecurityFilterChain(HttpSecurity http, EntraSettings settings,
                                                       JwtDecoder decoder) throws Exception {
        var cors = new CorsConfiguration();
        cors.setAllowedOrigins(settings.corsOrigins());
        cors.setAllowedMethods(List.of("GET", "POST", "OPTIONS"));
        cors.setAllowedHeaders(List.of("Authorization", "Content-Type"));
        cors.setExposedHeaders(List.of("Content-Disposition"));
        cors.setAllowCredentials(false);
        var source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", cors);

        http.cors(c -> c.configurationSource(source))
                // Only Authorization headers authenticate this stateless API. Cookies never grant access.
                .csrf(c -> c.disable())
                .sessionManagement(c -> c.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .requestCache(c -> c.disable())
                .formLogin(c -> c.disable())
                .httpBasic(c -> c.disable())
                .logout(c -> c.disable())
                .authorizeHttpRequests(c -> c
                        .requestMatchers(HttpMethod.GET, "/api/health").permitAll()
                        .anyRequest().access((authentication, context) -> {
                            var auth = authentication.get();
                            if (!(auth instanceof JwtAuthenticationToken token) || !auth.isAuthenticated()) {
                                return new AuthorizationDecision(false);
                            }
                            var jwt = token.getToken();
                            Object scopes = jwt.getClaims().get("scp");
                            boolean scope = scopes instanceof String value
                                    && Arrays.asList(value.split(" ")).contains(settings.requiredScope());
                            // All delegated users in either configured organization are authorized.
                            // The decoder validates the tenant, stable user ID, and API token before this check.
                            return new AuthorizationDecision(settings.configured() && scope
                                    && settings.tenantIds().contains(jwt.getClaimAsString("tid")));
                        }))
                .exceptionHandling(c -> c
                        .authenticationEntryPoint((request, response, exception) -> failure(response, 401))
                        .accessDeniedHandler((request, response, exception) -> failure(response, 403)))
                .oauth2ResourceServer(c -> c
                        .jwt(jwt -> jwt.decoder(decoder))
                        .authenticationEntryPoint((request, response, exception) -> failure(response, 401))
                        .accessDeniedHandler((request, response, exception) -> failure(response, 403)));
        return http.build();
    }

    private static void failure(HttpServletResponse response, int status) throws IOException {
        response.setStatus(status);
        response.setContentType("application/problem+json");
        response.setHeader("Cache-Control", "no-store");
        response.setHeader("WWW-Authenticate", status == 401 ? "Bearer" : "Bearer error=\"insufficient_scope\"");
        String detail = status == 401 ? "Microsoft sign-in is required or the API access token is invalid."
                : "Access restricted. Your account lacks the required permission for this application.";
        response.getWriter().write("{\"status\":" + status + ",\"detail\":\"" + detail + "\"}");
    }
}
