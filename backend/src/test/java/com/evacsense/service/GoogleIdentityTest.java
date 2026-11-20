package com.evacsense.service;

import tools.jackson.databind.ObjectMapper;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.SignatureAlgorithm;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.security.KeyPairGenerator;
import java.time.Instant;
import java.util.Date;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class GoogleIdentityTest {
    @Test void verifiesSignedTokensAndConsumesTheChallengeOnlyOnce() throws Exception {
        var identity = new GoogleIdentity(new ObjectMapper(), "evacsense-test-client");
        var generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        var pair = generator.generateKeyPair();
        ReflectionTestUtils.setField(identity, "keys", Map.of("google-test-key", pair.getPublic()));
        ReflectionTestUtils.setField(identity, "refreshed", Instant.now());
        var challenge = identity.challenge();
        String token = Jwts.builder().setHeaderParam("kid", "google-test-key")
                .setIssuer("https://accounts.google.com").setAudience(challenge.clientId()).setSubject("test-identity")
                .setExpiration(Date.from(Instant.now().plusSeconds(180))).claim("nonce", challenge.nonce())
                .claim("email", "Student@cit.edu").claim("email_verified", true).claim("hd", "cit.edu")
                .signWith(pair.getPrivate(), SignatureAlgorithm.RS256).compact();
        var account = identity.verify(token);
        assertEquals("student@cit.edu", account.email());
        assertEquals("cit.edu", account.hostedDomain());
        assertThrows(JwtException.class, () -> identity.verify(token));
        assertThrows(RuntimeException.class, () -> identity.verify("not-an-id-token"));
    }
}
