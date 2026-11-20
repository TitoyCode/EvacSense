package com.evacsense.service;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import io.jsonwebtoken.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.math.BigInteger;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.security.Key;
import java.security.KeyFactory;
import java.security.SecureRandom;
import java.security.spec.RSAPublicKeySpec;
import java.time.Duration;
import java.time.Instant;
import java.util.*;

@Service
public class GoogleIdentity {
    private static final URI GOOGLE_KEYS = URI.create("https://www.googleapis.com/oauth2/v3/certs");
    private static final Set<String> ISSUERS = Set.of("https://accounts.google.com", "accounts.google.com");
    private final String clientId;
    private final ObjectMapper json;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(4)).build();
    private final SecureRandom random = new SecureRandom();
    private final Map<String, Instant> nonces = new LinkedHashMap<>();
    private Map<String, Key> keys = Map.of();
    private Instant refreshed = Instant.EPOCH;

    public GoogleIdentity(ObjectMapper json, @Value("${evacsense.google.client.id:}") String clientId) {
        this.json = json;
        this.clientId = clientId.strip();
    }

    public record Challenge(String clientId, String nonce) {}
    public record Account(String subject, String email, String name, String hostedDomain) {}

    public boolean configured() { return !clientId.isBlank(); }

    public synchronized Challenge challenge() {
        Instant now = Instant.now();
        nonces.values().removeIf(expiry -> !expiry.isAfter(now));
        if (nonces.size() >= 4096) throw new IllegalStateException("Sign-in is busy. Try again in a few minutes.");
        byte[] bytes = new byte[32];
        random.nextBytes(bytes);
        String nonce = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        nonces.put(nonce, now.plusSeconds(300));
        return new Challenge(clientId, nonce);
    }

    public Account verify(String credential) {
        if (!configured() || credential == null || credential.length() > 12000) throw new JwtException("Google credential is unavailable.");
        Claims claims = Jwts.parserBuilder().requireAudience(clientId)
                .setAllowedClockSkewSeconds(30)
                .setSigningKeyResolver(new SigningKeyResolverAdapter() {
                    @Override public Key resolveSigningKey(JwsHeader header, Claims ignored) {
                        if (!"RS256".equals(header.getAlgorithm()) || header.getKeyId() == null) {
                            throw new JwtException("Unexpected Google signing algorithm.");
                        }
                        return key(header.getKeyId());
                    }
                }).build().parseClaimsJws(credential).getBody();
        String issuer = claims.getIssuer();
        String email = claims.get("email", String.class);
        String subject = claims.getSubject();
        String nonce = claims.get("nonce", String.class);
        if (issuer == null || !ISSUERS.contains(issuer) || claims.getExpiration() == null
                || subject == null || subject.isBlank() || email == null || email.isBlank()
                || !Boolean.TRUE.equals(claims.get("email_verified", Boolean.class)) || !consume(nonce)) {
            throw new JwtException("Google did not verify this sign-in.");
        }
        return new Account(subject, email.strip().toLowerCase(Locale.ROOT),
                claims.get("name", String.class), claims.get("hd", String.class));
    }

    private synchronized boolean consume(String nonce) {
        Instant expiry = nonces.remove(nonce);
        return expiry != null && expiry.isAfter(Instant.now());
    }

    private synchronized Key key(String id) {
        Instant now = Instant.now();
        boolean stale = refreshed.plusSeconds(1800).isBefore(now);
        if ((stale || !keys.containsKey(id)) && refreshed.plusSeconds(20).isBefore(now)) {
            try {
                var request = HttpRequest.newBuilder(GOOGLE_KEYS).timeout(Duration.ofSeconds(5)).build();
                var response = http.send(request, HttpResponse.BodyHandlers.ofString());
                if (response.statusCode() != 200) throw new JwtException("Google public keys are unavailable.");
                Map<String, Key> signingKeys = new HashMap<>();
                KeyFactory rsa = KeyFactory.getInstance("RSA");
                for (JsonNode item : json.readTree(response.body()).path("keys")) {
                    if (!"RSA".equals(item.path("kty").asText()) || !"RS256".equals(item.path("alg").asText())) continue;
                    Base64.Decoder decoder = Base64.getUrlDecoder();
                    var spec = new RSAPublicKeySpec(new BigInteger(1, decoder.decode(item.path("n").asText())),
                            new BigInteger(1, decoder.decode(item.path("e").asText())));
                    signingKeys.put(item.path("kid").asText(), rsa.generatePublic(spec));
                }
                keys = Map.copyOf(signingKeys);
                refreshed = now;
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
                throw new JwtException("Google key retrieval was interrupted.", error);
            } catch (Exception error) {
                throw new JwtException("Could not retrieve Google public keys.", error);
            }
        }
        Key signingKey = keys.get(id);
        if (signingKey == null) throw new JwtException("Unknown Google signing key.");
        return signingKey;
    }
}
