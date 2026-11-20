package com.evacsense.controller;

import com.evacsense.config.CampusSettings;
import com.evacsense.model.User;
import com.evacsense.repository.UserRepository;
import com.evacsense.security.RequireRole;
import com.evacsense.security.Roles;
import com.evacsense.service.SessionLogger;
import jakarta.servlet.http.HttpServletRequest;
import org.mindrot.jbcrypt.BCrypt;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.Map;

@RestController
@RequestMapping("/api/setup")
public class SetupController {
    private final CampusSettings campus;
    private final UserRepository users;
    private final SessionLogger logger;

    public SetupController(CampusSettings campus, UserRepository users, SessionLogger logger) {
        this.campus = campus;
        this.users = users;
        this.logger = logger;
    }

    @RequireRole(Roles.SYSTEM_ADMIN)
    @GetMapping("/session")
    public Map<String, Object> current(HttpServletRequest request) {
        return Map.of("status", "success", "user", summary((User) request.getAttribute("currentUser")));
    }

    // The launcher uses this after provisioning to verify the first Admin exists.
    @RequireRole(Roles.SYSTEM_ADMIN)
    @GetMapping("/enrollments")
    public ResponseEntity<Map<String, Object>> enrolled(@RequestParam String email) {
        return users.findByEmail(email).map(user -> ResponseEntity.ok(Map.of("status", "success", "user", summary(user))))
                .orElseGet(() -> error(404, "This campus account is not enrolled."));
    }

    public record Enrollment(String id, String name, String email, String role, String password) {}

    @RequireRole(Roles.SYSTEM_ADMIN)
    @PostMapping("/enrollments")
    public ResponseEntity<Map<String, Object>> enroll(@RequestBody Enrollment form, HttpServletRequest request) {
        String id = clean(form.id());
        String name = clean(form.name());
        String email = clean(form.email()).toLowerCase(Locale.ROOT);
        String role = clean(form.role());
        String demoPassword = form.password();
        if (!id.matches("[a-zA-Z0-9_-]{1,64}") || name.isEmpty() || name.length() > 120
                || email.length() > 150 || !campus.accepts(email) || !Roles.CAMPUS.contains(role)) {
            return error(400, "Enter a campus ID, name, institutional email, and campus role.");
        }
        if (demoPassword != null && !demoPassword.isBlank() && (!campus.demoAuth() || demoPassword.length() < 12
                || demoPassword.getBytes(StandardCharsets.UTF_8).length > 72)) {
            return error(400, "Demo passwords must contain 12 to 72 bytes and are available in local demo mode.");
        }
        if (users.findByIdOrEmail(id, email).isPresent()) return error(409, "This campus ID or email is already enrolled.");
        String hash = campus.demoAuth() && demoPassword != null && !demoPassword.isBlank()
                ? BCrypt.hashpw(demoPassword, BCrypt.gensalt(12)) : null;
        User user = users.save(new User(id, name, email, hash, role, "", "active"));
        User actor = (User) request.getAttribute("currentUser");
        logger.logEvent("registration", actor.getEmail(), request.getRemoteAddr(), "Campus account enrolled: " + id + " (" + role + ")");
        return ResponseEntity.status(201).body(Map.of("status", "success", "user", summary(user)));
    }

    private String clean(String value) { return value == null ? "" : value.strip(); }
    private Map<String, Object> summary(User user) {
        return Map.of("id", user.getId(), "name", user.getName(), "email", user.getEmail(), "role", user.getRole());
    }
    private ResponseEntity<Map<String, Object>> error(int code, String message) {
        return ResponseEntity.status(code).body(Map.of("status", "error", "message", message));
    }
}
