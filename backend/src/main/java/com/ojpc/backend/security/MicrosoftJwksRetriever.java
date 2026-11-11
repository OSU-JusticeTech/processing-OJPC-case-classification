package com.ojpc.backend.security;

import com.nimbusds.jose.util.DefaultResourceRetriever;
import com.nimbusds.jose.util.JSONObjectUtils;
import com.nimbusds.jose.util.Resource;
import com.nimbusds.jose.util.ResourceRetriever;

import java.io.IOException;
import java.net.URL;
import java.text.ParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** Checks Microsoft's per-key issuer binding before Nimbus caches and uses its signing keys. */
final class MicrosoftJwksRetriever implements ResourceRetriever {
    private final String issuer;
    private final ResourceRetriever http = new DefaultResourceRetriever(5000, 5000, 1024 * 1024);

    MicrosoftJwksRetriever(String tenant) {
        this.issuer = EntraSettings.issuer(tenant);
    }

    @Override
    public Resource retrieveResource(URL url) throws IOException {
        Resource resource = http.retrieveResource(url);
        return new Resource(filter(resource.getContent()), "application/json");
    }

    String filter(String json) throws IOException {
        try {
            Map<String, Object>[] keys = JSONObjectUtils.getJSONObjectArray(JSONObjectUtils.parse(json), "keys");
            List<Map<String, Object>> trusted = new ArrayList<>();
            if (keys != null) {
                for (Map<String, Object> key : keys) {
                    Object keyIssuer = key.get("issuer");
                    Object operations = key.get("key_ops");
                    boolean issuerMatches = issuer.equals(keyIssuer)
                            || "https://login.microsoftonline.com/{tenantid}/v2.0".equals(keyIssuer);
                    boolean signingKey = "RSA".equals(key.get("kty"))
                            && (key.get("use") == null || "sig".equals(key.get("use")))
                            && (key.get("alg") == null || "RS256".equals(key.get("alg")))
                            && (operations == null || (operations instanceof List<?> list && list.contains("verify")));
                    if (issuerMatches && signingKey) trusted.add(key);
                }
            }
            if (trusted.isEmpty()) throw new IOException("No trusted Microsoft signing keys.");
            return JSONObjectUtils.toJSONString(Map.of("keys", trusted));
        } catch (ParseException exception) {
            throw new IOException("Invalid Microsoft signing key document.", exception);
        }
    }
}
