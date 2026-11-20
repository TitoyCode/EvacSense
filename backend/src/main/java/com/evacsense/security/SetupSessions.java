package com.evacsense.security;

import com.evacsense.model.User;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.SignatureAlgorithm;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.nio.charset.StandardCharsets;
import java.security.Key;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Arrays;
import java.util.Date;
import java.util.Locale;
import java.util.Set;
import java.util.stream.Collectors;

@Component
public class SetupSessions {
    private static final String ISSUER = "evacsense-platform";
    private static final String AUDIENCE = "campus-setup";
    private static final String DEMO_EMAIL = "setup@evacsense.local";
    private final Key key;
    private final Set<String> allowed;
    private final String demoPassword;

    public SetupSessions(@Value("${evacsense.platform.key:}") String secret,
                         @Value("${evacsense.setup.admins:}") String admins,
                         @Value("${evacsense.setup.demo.password:}") String demoPassword) {
        byte[] bytes = secret.getBytes(StandardCharsets.UTF_8);
        key = bytes.length >= 32 ? Keys.hmacShaKeyFor(bytes) : null;
        allowed = Arrays.stream(admins.split(",")).map(String::strip).map(address -> address.toLowerCase(Locale.ROOT))
                .filter(address -> !address.isEmpty()).collect(Collectors.toUnmodifiableSet());
        this.demoPassword = demoPassword;
    }

    public boolean available() { return key != null; }
    public boolean accepts(String email) { return available() && allowed.contains(email); }
    public boolean isDemoAccount(String email) { return DEMO_EMAIL.equals(email); }
    public boolean acceptsDemo(String password) {
        return available() && !demoPassword.isBlank() && password != null && MessageDigest.isEqual(
                demoPassword.getBytes(StandardCharsets.UTF_8), password.getBytes(StandardCharsets.UTF_8));
    }
    public User demoUser() { return user(DEMO_EMAIL, "EvacSense setup team"); }

    public User user(String email, String name) {
        return new User("setup:" + email, name == null || name.isBlank() ? email : name, email, null,
                Roles.SYSTEM_ADMIN, "EvacSense setup", "active");
    }

    public String issue(User principal) {
        Instant now = Instant.now();
        return Jwts.builder().setIssuer(ISSUER).setAudience(AUDIENCE).setSubject(principal.getId())
                .claim("email", principal.getEmail()).claim("name", principal.getName())
                .setIssuedAt(Date.from(now)).setExpiration(Date.from(now.plusSeconds(3600)))
                .signWith(key, SignatureAlgorithm.HS256).compact();
    }

    public User verify(String token, boolean demoMode) {
        if (!available()) return null;
        try {
            Claims claims = Jwts.parserBuilder().requireIssuer(ISSUER).requireAudience(AUDIENCE)
                    .setSigningKey(key).build().parseClaimsJws(token).getBody();
            String email = claims.get("email", String.class);
            if (claims.getExpiration() == null || (!accepts(email) && !(isDemoAccount(email) && demoMode))) return null;
            return user(email, claims.get("name", String.class));
        } catch (RuntimeException invalid) {
            return null;
        }
    }
}
