package com.evacsense.controller;

import com.evacsense.model.User;
import com.evacsense.config.CampusSettings;
import com.evacsense.repository.UserRepository;
import com.evacsense.security.RequireRole;
import com.evacsense.security.Roles;
import com.evacsense.security.SetupSessions;
import com.evacsense.service.GoogleIdentity;
import com.evacsense.service.FaceRecognitionService;
import com.evacsense.service.JwtService;
import com.evacsense.service.SessionLogger;
import jakarta.servlet.http.HttpServletRequest;
import org.mindrot.jbcrypt.BCrypt;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDateTime;
import java.util.*;
import io.jsonwebtoken.JwtException;

@RestController
@RequestMapping("/api")
public class AuthController {
    private static final Set<String> REQUESTABLE_ROLES = Set.of("Student", "Teacher", "Drill Coordinator");
    @Autowired private CampusSettings campus;
    @Autowired private GoogleIdentity google;
    @Autowired private SetupSessions setup;
    @Autowired private FaceRecognitionService faceVerification;

    @GetMapping("/campus")
    public Map<String, Object> getCampus() {
        return Map.of("status", "success", "name", campus.name(), "domains", campus.domains(), "managed", campus.managed(),
                "citDirectory", campus.hasCitDirectory(), "google", google.configured(), "demoAuth", campus.demoAuth(),
                "faceVerification", faceVerification.configured(), "registration", google.configured() || campus.demoAuth());
    }

    @GetMapping("/auth/google-challenge")
    public ResponseEntity<?> googleChallenge() {
        if (!google.configured()) return buildErrorResponse(HttpStatus.SERVICE_UNAVAILABLE, "Google sign-in is unavailable.", "No Google OAuth client is configured.");
        try {
            return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(google.challenge());
        } catch (IllegalStateException busy) {
            return buildErrorResponse(HttpStatus.TOO_MANY_REQUESTS, busy.getMessage(), "Try again shortly.");
        }
    }

    @PostMapping("/auth/google")
    public ResponseEntity<Map<String, Object>> googleLogin(@RequestBody Map<String, String> body, HttpServletRequest request) {
        if (!google.configured()) return buildErrorResponse(HttpStatus.SERVICE_UNAVAILABLE, "Google sign-in is unavailable.", "No Google OAuth client is configured.");
        GoogleIdentity.Account account;
        try {
            account = google.verify(body.get("credential"));
        } catch (JwtException | IllegalArgumentException rejected) {
            return buildErrorResponse(HttpStatus.UNAUTHORIZED, "Google could not verify this sign-in. Try again.", "A valid Google credential is required.");
        }
        if (setup.accepts(account.email()) && (account.email().endsWith("@gmail.com") || account.hostedDomain() != null)) {
            User user = setup.user(account.email(), account.name());
            return signedIn(user, setup.issue(user), getClientIp(request), true);
        }
        if (!isCampusAccount(account)) {
            return buildErrorResponse(HttpStatus.FORBIDDEN, "Use a verified Google Workspace account for this campus.", "The email and hosted domain must be approved for this campus.");
        }
        User user = userRepository.findByEmail(account.email()).orElse(null);
        if (user == null) {
            return buildErrorResponse(HttpStatus.FORBIDDEN, "Request campus access or sign in with your enrolled account.", "Open your own campus workspace before requesting access.");
        }
        if (!"active".equals(user.getStatus()) || !Roles.CAMPUS.contains(user.getRole())) {
            String message = switch (user.getStatus()) {
                case "Pending Approval" -> "Your campus access request is waiting for administrator review.";
                case "Rejected" -> "Your campus access request was declined. Contact the campus administrator.";
                default -> "Your account is inactive. Contact the campus administrator.";
            };
            return buildErrorResponse(HttpStatus.FORBIDDEN, message, "Active campus enrollment is required.");
        }
        if (userRepository.bindGoogle(user.getId(), account.subject()) != 1) {
            return buildErrorResponse(HttpStatus.FORBIDDEN, "This Google identity does not match the enrollment.", "Contact the EvacSense setup team.");
        }
        return signedIn(user, jwtService.signToken(user, true), getClientIp(request), true);
    }

    private boolean isCampusAccount(GoogleIdentity.Account account) {
        return campus.accepts(account.email()) && account.hostedDomain() != null
                && campus.domains().contains(account.hostedDomain().toLowerCase(Locale.ROOT));
    }

    @PostMapping("/auth/google-registration")
    public ResponseEntity<Map<String, Object>> googleRegistration(@RequestBody Map<String, String> body,
                                                                  HttpServletRequest request) {
        if (!google.configured()) return buildErrorResponse(HttpStatus.SERVICE_UNAVAILABLE, "Campus registration is unavailable.", "Google sign-in must be configured.");
        String id = Objects.toString(body.get("id"), "").strip();
        String role = Objects.toString(body.get("role"), "");
        if (!id.matches("[a-zA-Z0-9_-]{1,64}") || !REQUESTABLE_ROLES.contains(role)) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "Enter your campus ID and choose Student, Teacher, or Drill Coordinator.", "Administrator accounts are provisioned by the setup team.");
        }

        GoogleIdentity.Account account;
        try {
            account = google.verify(body.get("credential"));
        } catch (JwtException | IllegalArgumentException rejected) {
            return buildErrorResponse(HttpStatus.UNAUTHORIZED, "Google could not verify this request. Try again.", "Use your campus Google Workspace account.");
        }
        if (!isCampusAccount(account) || setup.accepts(account.email())) {
            return buildErrorResponse(HttpStatus.FORBIDDEN, "Use a verified institutional Google account for this campus.", "Setup team accounts sign in directly.");
        }
        String name = account.name() == null || account.name().isBlank() ? account.email() : account.name().strip();
        if (account.email().length() > 150 || name.length() > 150) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "Contact your campus Admin to enroll this account.", "The Google profile exceeds the campus account limits.");
        }

        int inserted = userRepository.insertGoogleRegistration(id, name, account.email(), role, account.subject());
        if (inserted == 0) {
            var existing = userRepository.findByEmail(account.email()).orElse(null);
            if (existing != null && account.subject().equals(existing.getGoogleSubject())) {
                return switch (existing.getStatus()) {
                    case "Pending Approval" -> ResponseEntity.ok(Map.of("status", "success", "message",
                            "Your access request is already waiting for campus review."));
                    case "active" -> buildErrorResponse(HttpStatus.CONFLICT, "This account is enrolled. Return to sign-in.", "No new request is needed.");
                    case "Rejected" -> buildErrorResponse(HttpStatus.CONFLICT, "Your request was declined. Contact the campus administrator.", "Your previous review is still on file.");
                    default -> buildErrorResponse(HttpStatus.CONFLICT, "Contact the campus administrator about this account.", "The request could not be accepted.");
                };
            }
            return buildErrorResponse(HttpStatus.CONFLICT, "This campus ID or email is already in use.", "Ask the campus administrator to help you recover your enrollment.");
        }
        sessionLogger.logEvent("registration", account.email(), getClientIp(request), "Verified campus access request (" + role + ")");
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("status", "success",
                "message", "Your campus Admin will review the request. Sign in with the same Google account after approval."));
    }

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private JwtService jwtService;

    @Autowired
    private SessionLogger sessionLogger;

    private String getRoleRedirect(String role) {
        switch (role) {
            case Roles.SYSTEM_ADMIN: return "/setup";
            case "Student": return "/student-dashboard";
            case "Teacher": return "/teacher-dashboard";
            case "Drill Coordinator": return "/coordinator-dashboard";
            case "Admin": return "/admin-dashboard";
            default: return "/";
        }
    }

    private String getClientIp(HttpServletRequest request) {
        String ip = request.getHeader("X-Forwarded-For");
        if (ip == null || ip.isEmpty() || "unknown".equalsIgnoreCase(ip)) {
            ip = request.getRemoteAddr();
        }
        return ip != null ? ip : "127.0.0.1";
    }

    private ResponseEntity<Map<String, Object>> buildErrorResponse(HttpStatus status, String message, String errorDetail) {
        Map<String, Object> response = new HashMap<>();
        response.put("status", "error");
        response.put("message", message);
        response.put("errors", Arrays.asList(errorDetail));
        return new ResponseEntity<>(response, status);
    }

    // 1. Password-Based Login
    @PostMapping("/auth/login")
    public ResponseEntity<Map<String, Object>> login(@RequestBody Map<String, String> body, HttpServletRequest request) {
        if (!campus.demoAuth()) return buildErrorResponse(HttpStatus.FORBIDDEN, "Sign in with your approved Google account.", "Password sign-in is available in local demo mode.");
        String email = body.get("email");
        if (email != null) email = email.strip().toLowerCase(Locale.ROOT);
        String password = body.get("password");
        String ip = getClientIp(request);

        if (email == null || password == null) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "Missing email or password credentials.", 
                    "Both email and password are required.");
        }

        if (setup.isDemoAccount(email)) {
            if (!setup.acceptsDemo(password)) {
                sessionLogger.logEvent("failed_attempt", email, ip, "Invalid System Admin demo credentials");
                return buildErrorResponse(HttpStatus.UNAUTHORIZED, "Invalid email or password credentials.",
                        "Use the System Admin credentials printed by the local demo launcher.");
            }
            User user = setup.demoUser();
            return signedIn(user, setup.issue(user), ip, false);
        }

        // Domain verification
        if (!campus.accepts(email)) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "Access Restricted.", 
                    "Use an email address on one of this campus's institutional domains.");
        }

        Optional<User> userOpt = userRepository.findByEmail(email);
        if (userOpt.isEmpty()) {
            sessionLogger.logEvent("failed_attempt", email, ip, "Login failed: Account not found");
            return buildErrorResponse(HttpStatus.UNAUTHORIZED, "Invalid email or password credentials.", 
                    "User account does not exist.");
        }

        User user = userOpt.get();
        if (!Roles.CAMPUS.contains(user.getRole())) {
            return buildErrorResponse(HttpStatus.FORBIDDEN, "This account has no campus role.",
                    "Contact the EvacSense setup team.");
        }

        // Check locked status
        if ("locked".equals(user.getStatus())) {
            sessionLogger.logEvent("failed_attempt", email, ip, "Login blocked: Account locked");
            Map<String, Object> response = new HashMap<>();
            response.put("status", "locked");
            response.put("action", "login");
            response.put("user", Map.of("id", user.getId(), "name", user.getName(), "email", user.getEmail(), "role", user.getRole(), "department", user.getDepartment() != null ? user.getDepartment() : ""));
            response.put("session", null);
            response.put("redirect", null);
            response.put("message", "Your account has been locked due to 3 failed login attempts. Contact an Admin.");
            response.put("errors", Arrays.asList("Account status is locked."));
            return new ResponseEntity<>(response, HttpStatus.FORBIDDEN);
        }

        // Check Pending Approval
        if ("Pending Approval".equals(user.getStatus())) {
            sessionLogger.logEvent("failed_attempt", email, ip, "Login blocked: Account pending approval");
            Map<String, Object> response = new HashMap<>();
            response.put("status", "error");
            response.put("action", "login");
            response.put("message", "Account pending admin approval");
            response.put("errors", Arrays.asList("This account requires administrator review before activation."));
            return new ResponseEntity<>(response, HttpStatus.FORBIDDEN);
        }

        // Check Rejected
        if ("Rejected".equals(user.getStatus())) {
            sessionLogger.logEvent("failed_attempt", email, ip, "Login blocked: Account rejected");
            return buildErrorResponse(HttpStatus.FORBIDDEN, "Your registration request has been rejected by an administrator.", 
                    "Registration request rejected.");
        }

        // Verify password
        if (user.getPasswordHash() == null || !BCrypt.checkpw(password, user.getPasswordHash())) {
            int attempts = user.getFailedAttempts() + 1;
            String status = "active";
            String message = "Invalid email or password credentials.";

            if (attempts >= 3) {
                status = "locked";
                message = "Your account has been locked due to 3 failed login attempts. Please contact IT support.";
                user.setStatus("locked");
                user.setFailedAttempts(attempts);
                userRepository.save(user);
                sessionLogger.logEvent("failed_attempt", email, ip, "Account locked due to " + attempts + " failed attempts");
            } else {
                user.setFailedAttempts(attempts);
                userRepository.save(user);
                sessionLogger.logEvent("failed_attempt", email, ip, "Login failed: Incorrect password (attempt " + attempts + "/3)");
            }

            Map<String, Object> response = new HashMap<>();
            response.put("status", status.equals("locked") ? "locked" : "error");
            response.put("action", "login");
            response.put("user", Map.of("id", user.getId(), "name", user.getName(), "email", user.getEmail(), "role", user.getRole()));
            response.put("message", message);
            response.put("errors", Arrays.asList("Authentication failed. Attempt " + attempts + " of 3."));
            return new ResponseEntity<>(response, HttpStatus.UNAUTHORIZED);
        }

        // Success Login
        user.setFailedAttempts(0);
        userRepository.save(user);

        return signedIn(user, jwtService.signToken(user, false), ip, false);
    }

    private ResponseEntity<Map<String, Object>> signedIn(User user, String token, String ip, boolean verifiedGoogle) {
        sessionLogger.logEvent("login", user.getEmail(), ip, verifiedGoogle ? "Verified Google sign-in" : "Successful demo sign-in");

        Map<String, Object> response = new HashMap<>();
        response.put("status", "success");
        response.put("action", "login");
        response.put("user", Map.of("id", user.getId(), "name", user.getName(), "email", user.getEmail(), "role", user.getRole(), "department", user.getDepartment() != null ? user.getDepartment() : ""));
        response.put("session", Map.of("token", token, "expiresIn", "1 hour", "isValid", true));
        response.put("redirect", getRoleRedirect(user.getRole()));
        response.put("message", "Welcome back, " + user.getName() + "!");
        response.put("errors", Collections.emptyList());

        return ResponseEntity.ok(response);
    }

    // 4. Student Self-Registration
    @PostMapping("/auth/register/student")
    public ResponseEntity<Map<String, Object>> registerStudent(@RequestBody Map<String, String> body, HttpServletRequest request) {
        if (!campus.demoAuth()) return buildErrorResponse(HttpStatus.FORBIDDEN, "Contact the EvacSense setup team to enroll.", "Campus accounts require an approved enrollment.");
        String name = body.get("name");
        String email = body.get("email");
        if (email != null) email = email.strip().toLowerCase(Locale.ROOT);
        String studentId = body.get("studentId");
        String password = body.get("password");
        String deviceId = body.get("deviceId");
        String ip = getClientIp(request);

        if (name == null || email == null || studentId == null || password == null) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "Invalid submission.", 
                    "All registration fields (name, email, student ID, password) are required.");
        }
        if (!studentId.matches("[0-9]{2}-[0-9]{4}-[0-9]{3}")) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "Invalid student ID.", "Use the format ##-####-###.");
        }

        if (!campus.accepts(email)) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "Registration Filter Rejection.", 
                    "Students must register using a valid institutional email (on this campus).");
        }

        Optional<User> exists = userRepository.findByIdOrEmail(studentId, email);
        if (exists.isPresent()) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "Duplicate Account Detected.", 
                    "An account with this email or Student ID has already been registered in EvacSense.");
        }

        String hash = BCrypt.hashpw(password, BCrypt.gensalt(10));
        User student = new User(studentId, name, email, hash, "Student", "", campus.managed() ? "Pending Approval" : "active");
        student.setDeviceId(deviceId);
        userRepository.save(student);

        sessionLogger.logEvent("login", email, ip, "Student account self-registration verified. ID: " + studentId);

        Map<String, Object> response = new HashMap<>();
        response.put("status", "success");
        response.put("action", "registration");
        response.put("user", Map.of("id", student.getId(), "name", student.getName(), "email", student.getEmail(), "role", student.getRole()));
        response.put("session", null);
        response.put("redirect", "/");
        response.put("message", campus.managed() ? "Account pending administrator approval." : "Student registration successful. You can now sign in.");
        response.put("errors", Collections.emptyList());

        return new ResponseEntity<>(response, HttpStatus.CREATED);
    }

    // 5. Staff Registration (Teacher/Coordinator)
    @PostMapping("/auth/register/staff")
    public ResponseEntity<Map<String, Object>> registerStaff(@RequestBody Map<String, String> body, HttpServletRequest request) {
        if (!campus.demoAuth()) return buildErrorResponse(HttpStatus.FORBIDDEN, "Contact the EvacSense setup team to enroll.", "Campus accounts require an approved enrollment.");
        String name = body.get("name");
        String email = body.get("email");
        if (email != null) email = email.strip().toLowerCase(Locale.ROOT);
        String employeeId = body.get("employeeId");
        String password = body.get("password");
        String deviceId = body.get("deviceId");
        String role = body.get("role");
        String ip = getClientIp(request);

        if (name == null || email == null || employeeId == null || password == null || role == null) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "Invalid submission.", 
                    "All registration fields (name, email, employee ID, password, role) are required.");
        }
        if (!employeeId.matches("[0-9]{2}-[0-9]{4}-[0-9]{3}")) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "Invalid employee ID.", "Use the format ##-####-###.");
        }

        if (!campus.accepts(email)) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "Registration Filter Rejection.", 
                    "Staff/Faculty must register using a valid institutional email (on this campus).");
        }

        if (!"Teacher".equals(role) && !"Drill Coordinator".equals(role)) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "Invalid role assignment.", 
                    "Requested role must be Teacher or Drill Coordinator.");
        }

        Optional<User> exists = userRepository.findByIdOrEmail(employeeId, email);
        if (exists.isPresent()) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "Duplicate Account Detected.", 
                    "An account with this email or Employee ID is already registered.");
        }

        String hash = BCrypt.hashpw(password, BCrypt.gensalt(10));
        String dept = "Teacher".equals(role) ? "College of Computer Studies" : "Safety Office";
        
        User staff = new User(employeeId, name, email, hash, role, dept, "Pending Approval");
        staff.setDeviceId(deviceId);
        userRepository.save(staff);

        sessionLogger.logEvent("recovery", email, ip, "Staff registration request submitted. Role: " + role + ", ID: " + employeeId);

        Map<String, Object> response = new HashMap<>();
        response.put("status", "pending");
        response.put("action", "registration");
        response.put("user", Map.of("id", staff.getId(), "name", staff.getName(), "email", staff.getEmail(), "role", staff.getRole(), "department", staff.getDepartment()));
        response.put("session", null);
        response.put("redirect", "/");
        response.put("message", "Account pending admin approval");
        response.put("errors", Collections.emptyList());

        return new ResponseEntity<>(response, HttpStatus.CREATED);
    }

    // 6. Token Validation Endpoint
    @RequireRole
    @GetMapping("/auth/validate-token")
    public ResponseEntity<Map<String, Object>> validateToken(HttpServletRequest request) {
        User user = (User) request.getAttribute("currentUser");
        String token = (String) request.getAttribute("token");
        String ip = getClientIp(request);

        sessionLogger.logEvent("token_validation", user.getEmail(), ip, "Token validation check successful");

        Map<String, Object> response = new HashMap<>();
        response.put("status", "success");
        response.put("action", "token_validation");
        response.put("user", Map.of("id", user.getId(), "name", user.getName(), "email", user.getEmail(), "role", user.getRole(), "department", user.getDepartment() != null ? user.getDepartment() : ""));
        response.put("session", Map.of("token", token, "expiresIn", "1 hour", "isValid", true));
        response.put("redirect", getRoleRedirect(user.getRole()));
        response.put("message", "Security token is valid.");
        response.put("errors", Collections.emptyList());

        return ResponseEntity.ok(response);
    }

    // 7. Logout
    @RequireRole
    @PostMapping("/auth/logout")
    public ResponseEntity<Map<String, Object>> logout(HttpServletRequest request) {
        User user = (User) request.getAttribute("currentUser");
        String ip = getClientIp(request);

        if (user != null) {
            sessionLogger.logEvent("logout", user.getEmail(), ip, "User logged out successfully");
        }

        Map<String, Object> response = new HashMap<>();
        response.put("status", "success");
        response.put("action", "logout");
        response.put("user", null);
        response.put("session", null);
        response.put("redirect", "/");
        response.put("message", "Logged out successfully. Session invalidated.");
        response.put("errors", Collections.emptyList());

        return ResponseEntity.ok(response);
    }

    // 8. Recovery Request
    @PostMapping("/auth/recovery")
    public ResponseEntity<Map<String, Object>> recoverAccount(@RequestBody Map<String, String> body, HttpServletRequest request) {
        if (!campus.demoAuth()) return ResponseEntity.ok(Map.of("status", "success", "message", "Recover your Google Workspace account with your institution."));
        if (campus.managed()) {
            return ResponseEntity.ok(Map.of("status", "success", "message", "Contact your campus administrator for account recovery."));
        }
        String email = body.get("email");
        if (email != null) email = email.strip().toLowerCase(Locale.ROOT);
        String ip = getClientIp(request);

        if (email == null) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "Recovery email is required.", "Email parameter is missing.");
        }

        if (!campus.accepts(email)) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "Invalid Institutional Email.", "Only institutional emails are registered in EvacSense.");
        }

        Optional<User> userOpt = userRepository.findByEmail(email);
        if (userOpt.isEmpty()) {
            return buildErrorResponse(HttpStatus.NOT_FOUND, "Account not found.", 
                    "The institutional email '" + email + "' is not registered in the system.");
        }

        User user = userOpt.get();
        sessionLogger.logEvent("recovery", email, ip, "Simulated password recovery link dispatched");

        Map<String, Object> response = new HashMap<>();
        response.put("status", "success");
        response.put("action", "recovery");
        response.put("user", Map.of("id", user.getId(), "name", user.getName(), "email", user.getEmail(), "role", user.getRole()));
        response.put("session", null);
        response.put("message", "Recovery email has been dispatched to " + email + ". Please check your institutional inbox.");
        response.put("errors", Collections.emptyList());

        return ResponseEntity.ok(response);
    }

    // 9. List Users (System Admin)
    @RequireRole("Admin")
    @GetMapping("/users")
    public ResponseEntity<Map<String, Object>> listUsers(HttpServletRequest request) {
        User admin = (User) request.getAttribute("currentUser");
        List<User> users = userRepository.findAll();

        List<Map<String, Object>> resolvedUsers = new ArrayList<>();
        for (User u : users) {
            resolvedUsers.add(Map.of(
                    "id", u.getId(),
                    "name", u.getName(),
                    "email", u.getEmail(),
                    "role", u.getRole(),
                    "department", u.getDepartment() != null ? u.getDepartment() : "",
                    "failedAttempts", u.getFailedAttempts(),
                    "status", u.getStatus()
            ));
        }

        Map<String, Object> response = new HashMap<>();
        response.put("status", "success");
        response.put("action", "list_users");
        response.put("user", Map.of("id", admin.getId(), "name", admin.getName(), "email", admin.getEmail(), "role", admin.getRole()));
        response.put("users", resolvedUsers);
        response.put("message", "All registered users fetched successfully.");
        response.put("errors", Collections.emptyList());

        return ResponseEntity.ok(response);
    }

    // 10. Update Role (System Admin)
    @RequireRole("Admin")
    @PutMapping("/users/{id}/role")
    public ResponseEntity<Map<String, Object>> updateRole(@PathVariable String id, @RequestBody Map<String, String> body, HttpServletRequest request) {
        String role = body.get("role");
        User admin = (User) request.getAttribute("currentUser");
        String ip = getClientIp(request);

        List<String> validRoles = Arrays.asList("Student", "Teacher", "Drill Coordinator");
        if (role == null || !validRoles.contains(role)) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "Invalid role assignment request.", 
                    "Role must be one of: " + String.join(", ", validRoles));
        }

        Optional<User> targetUserOpt = userRepository.findById(id);
        if (targetUserOpt.isEmpty()) {
            return buildErrorResponse(HttpStatus.NOT_FOUND, "Target user not found.", "No user found matching ID: " + id);
        }

        User targetUser = targetUserOpt.get();
        String previousRole = targetUser.getRole();
        if (!REQUESTABLE_ROLES.contains(previousRole) || !"active".equals(targetUser.getStatus())) {
            return buildErrorResponse(HttpStatus.FORBIDDEN, "Only active campus staff and student roles can be changed.", "Administrator access is assigned by the EvacSense setup team.");
        }
        targetUser.setRole(role);
        userRepository.save(targetUser);

        sessionLogger.logEvent("role_update", targetUser.getEmail(), ip, 
                "Role updated from '" + previousRole + "' to '" + role + "' by " + admin.getEmail());

        Map<String, Object> response = new HashMap<>();
        response.put("status", "success");
        response.put("action", "role_update");
        response.put("user", Map.of("id", targetUser.getId(), "name", targetUser.getName(), "email", targetUser.getEmail(), "role", targetUser.getRole()));
        response.put("message", "Successfully updated " + targetUser.getName() + "'s role from '" + previousRole + "' to '" + role + "'.");
        response.put("errors", Collections.emptyList());

        return ResponseEntity.ok(response);
    }

    // 11. List Pending Staff Registration Requests (System Admin)
    @RequireRole("Admin")
    @GetMapping("/admin/requests")
    public ResponseEntity<Map<String, Object>> listPendingRequests(HttpServletRequest request) {
        User admin = (User) request.getAttribute("currentUser");
        List<User> pending = userRepository.findByStatus("Pending Approval");

        List<Map<String, Object>> resolvedPending = new ArrayList<>();
        for (User u : pending) {
            resolvedPending.add(Map.of(
                    "id", u.getId(),
                    "name", u.getName(),
                    "email", u.getEmail(),
                    "role", u.getRole(),
                    "department", u.getDepartment() != null ? u.getDepartment() : "",
                    "deviceId", u.getDeviceId() != null ? u.getDeviceId() : "",
                    "createdAt", u.getCreatedAt() != null ? u.getCreatedAt().toString() : ""
            ));
        }

        Map<String, Object> response = new HashMap<>();
        response.put("status", "success");
        response.put("action", "list_pending");
        response.put("user", Map.of("id", admin.getId(), "name", admin.getName(), "email", admin.getEmail(), "role", admin.getRole()));
        response.put("requests", resolvedPending);
        response.put("message", "Pending registration requests fetched successfully.");
        response.put("errors", Collections.emptyList());

        return ResponseEntity.ok(response);
    }

    // 12. Approve Staff Registration Request (System Admin)
    @RequireRole("Admin")
    @PutMapping("/admin/requests/{id}/approve")
    public ResponseEntity<Map<String, Object>> approveRequest(@PathVariable String id, HttpServletRequest request) {
        User admin = (User) request.getAttribute("currentUser");
        String ip = getClientIp(request);

        Optional<User> targetUserOpt = userRepository.findById(id);
        if (targetUserOpt.isEmpty() || !"Pending Approval".equals(targetUserOpt.get().getStatus())) {
            return buildErrorResponse(HttpStatus.NOT_FOUND, "Pending request not found.", "No pending request matched ID: " + id);
        }

        User targetUser = targetUserOpt.get();
        if (userRepository.reviewRegistration(id, "active") != 1) {
            return buildErrorResponse(HttpStatus.CONFLICT, "This request is no longer pending.", "Refresh the registration requests.");
        }

        sessionLogger.logEvent("role_update", targetUser.getEmail(), ip, 
                "Registration request approved by Admin: " + admin.getEmail());

        Map<String, Object> response = new HashMap<>();
        response.put("status", "success");
        response.put("action", "approve_registration");
        response.put("user", Map.of("id", targetUser.getId(), "name", targetUser.getName(), "email", targetUser.getEmail(), "role", targetUser.getRole()));
        response.put("message", "Registration request for " + targetUser.getName() + " has been approved successfully.");
        response.put("errors", Collections.emptyList());

        return ResponseEntity.ok(response);
    }

    // 13. Reject Staff Registration Request (System Admin)
    @RequireRole("Admin")
    @PutMapping("/admin/requests/{id}/reject")
    public ResponseEntity<Map<String, Object>> rejectRequest(@PathVariable String id, @RequestBody Map<String, String> body, HttpServletRequest request) {
        String reason = body.get("reason");
        User admin = (User) request.getAttribute("currentUser");
        String ip = getClientIp(request);

        if (reason == null || reason.trim().isEmpty() || reason.length() > 500) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "Rejection reason is required.", 
                    "You must provide a clear validation reason to reject a registration.");
        }

        Optional<User> targetUserOpt = userRepository.findById(id);
        if (targetUserOpt.isEmpty() || !"Pending Approval".equals(targetUserOpt.get().getStatus())) {
            return buildErrorResponse(HttpStatus.NOT_FOUND, "Pending request not found.", "No pending request matched ID: " + id);
        }

        User targetUser = targetUserOpt.get();
        if (userRepository.reviewRegistration(id, "Rejected") != 1) {
            return buildErrorResponse(HttpStatus.CONFLICT, "This request is no longer pending.", "Refresh the registration requests.");
        }

        sessionLogger.logEvent("role_update", targetUser.getEmail(), ip, 
                "Registration request REJECTED by Admin: " + admin.getEmail() + ". Reason: " + reason);

        Map<String, Object> response = new HashMap<>();
        response.put("status", "success");
        response.put("action", "reject_registration");
        response.put("user", Map.of("id", targetUser.getId(), "name", targetUser.getName(), "email", targetUser.getEmail()));
        response.put("message", "Registration request for " + targetUser.getName() + " was rejected. Reason: " + reason);
        response.put("errors", Collections.emptyList());

        return ResponseEntity.ok(response);
    }

    // 14. Unlock Locked Account (System Admin)
    @RequireRole("Admin")
    @PutMapping("/admin/users/{id}/unlock")
    public ResponseEntity<Map<String, Object>> unlockAccount(@PathVariable String id, HttpServletRequest request) {
        User admin = (User) request.getAttribute("currentUser");
        String ip = getClientIp(request);

        Optional<User> targetUserOpt = userRepository.findById(id);
        if (targetUserOpt.isEmpty()) {
            return buildErrorResponse(HttpStatus.NOT_FOUND, "User not found.", "No user found matching ID: " + id);
        }

        User targetUser = targetUserOpt.get();
        if (!"locked".equals(targetUser.getStatus())) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "Account is not locked.", 
                    "User " + targetUser.getName() + " does not have a locked status.");
        }

        targetUser.setStatus("active");
        targetUser.setFailedAttempts(0);
        userRepository.save(targetUser);

        sessionLogger.logEvent("account_unlock", targetUser.getEmail(), ip, 
                "Account unlocked by Admin: " + admin.getEmail() + ". Failed attempts reset to 0.");

        Map<String, Object> response = new HashMap<>();
        response.put("status", "success");
        response.put("action", "unlock_account");
        response.put("user", Map.of("id", targetUser.getId(), "name", targetUser.getName(), "email", targetUser.getEmail(), "role", targetUser.getRole()));
        response.put("message", "Account for " + targetUser.getName() + " has been unlocked successfully. They may now log in.");
        response.put("errors", Collections.emptyList());

        return ResponseEntity.ok(response);
    }

    // 14. Register Student Photo (Facial Verification Baseline)
    @RequireRole("Student")
    @PostMapping("/auth/register-photo")
    public ResponseEntity<Map<String, Object>> registerStudentPhoto(@RequestBody Map<String, String> body, HttpServletRequest request) {
        String photoBase64 = body.get("photoBase64");
        User student = (User) request.getAttribute("currentUser");
        String ip = getClientIp(request);

        if (photoBase64 == null || photoBase64.trim().isEmpty()) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "Photo data is missing.", 
                    "You must provide a valid Base64 encoded image.");
        }

        student.setPhotoBase64(photoBase64);
        userRepository.save(student);

        sessionLogger.logEvent("photo_registration", student.getEmail(), ip, 
                "Student " + student.getId() + " registered facial biometric photo.");

        Map<String, Object> response = new HashMap<>();
        response.put("status", "success");
        response.put("action", "register_photo");
        response.put("message", "Facial biometric registered successfully.");
        response.put("errors", Collections.emptyList());

        return ResponseEntity.ok(response);
    }

    // 15. Check if student has a registered baseline photo
    @RequireRole("Student")
    @GetMapping("/auth/photo-status")
    public ResponseEntity<Map<String, Object>> getPhotoStatus(HttpServletRequest request) {
        User student = (User) request.getAttribute("currentUser");

        boolean hasPhoto = student.getPhotoBase64() != null && !student.getPhotoBase64().trim().isEmpty();

        Map<String, Object> response = new HashMap<>();
        response.put("status", "success");
        response.put("hasPhoto", hasPhoto);
        if (hasPhoto) {
            response.put("photoBase64", student.getPhotoBase64());
        }
        response.put("errors", Collections.emptyList());

        return ResponseEntity.ok(response);
    }
}
