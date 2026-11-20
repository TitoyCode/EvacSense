package com.evacsense.controller;

import com.evacsense.config.CampusSettings;
import com.evacsense.model.User;
import com.evacsense.repository.UserRepository;
import com.evacsense.security.Roles;
import com.evacsense.security.SetupSessions;
import com.evacsense.service.GoogleIdentity;
import com.evacsense.service.JwtService;
import com.evacsense.service.SessionLogger;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class AuthControllerTest {
    private final AuthController controller = new AuthController();
    private final CampusSettings campus = new CampusSettings();
    private final GoogleIdentity google = mock(GoogleIdentity.class);
    private final JwtService campusTokens = mock(JwtService.class);
    private final UserRepository users = mock(UserRepository.class);
    private final SetupSessions setup = new SetupSessions("test-key-for-platform-sessions-32-bytes",
            "setup.team@gmail.com,setup@outside.test", "test-demo-password");
    private final MockHttpServletRequest request = new MockHttpServletRequest();

    @BeforeEach
    void configureController() {
        ReflectionTestUtils.setField(campus, "domains", "campus.test");
        ReflectionTestUtils.setField(campus, "managed", true);
        ReflectionTestUtils.setField(controller, "campus", campus);
        ReflectionTestUtils.setField(controller, "google", google);
        ReflectionTestUtils.setField(controller, "userRepository", users);
        ReflectionTestUtils.setField(controller, "jwtService", campusTokens);
        ReflectionTestUtils.setField(controller, "setup", setup);
        ReflectionTestUtils.setField(controller, "sessionLogger", mock(SessionLogger.class));
        when(google.configured()).thenReturn(true);
    }

    @Test
    void sharedGoogleEndpointIssuesPlatformSessionForApprovedSetupAccount() {
        when(google.verify("setup-credential")).thenReturn(
                new GoogleIdentity.Account("setup-subject", "setup.team@gmail.com", "Setup Team", null));

        var response = controller.googleLogin(Map.of("credential", "setup-credential"), request);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertEquals("/setup", response.getBody().get("redirect"));
        User principal = setup.verify(tokenFrom(response.getBody()), false);
        assertNotNull(principal);
        assertEquals(Roles.SYSTEM_ADMIN, principal.getRole());
        verifyNoInteractions(users, campusTokens);
    }

    @Test
    void sharedGoogleEndpointIssuesCampusSessionForEnrolledAdmin() {
        var admin = new User("admin-1", "Campus Admin", "admin@campus.test", null, Roles.ADMIN, "", "active");
        when(google.verify("campus-credential")).thenReturn(
                new GoogleIdentity.Account("campus-subject", admin.getEmail(), admin.getName(), "campus.test"));
        when(users.findByEmail(admin.getEmail())).thenReturn(Optional.of(admin));
        when(users.bindGoogle(admin.getId(), "campus-subject")).thenReturn(1);
        when(campusTokens.signToken(admin, true)).thenReturn("campus-session");

        var response = controller.googleLogin(Map.of("credential", "campus-credential"), request);

        assertEquals(HttpStatus.OK, response.getStatusCode());
        assertEquals(Roles.ADMIN, ((Map<?, ?>) response.getBody().get("user")).get("role"));
        assertEquals("campus-session", tokenFrom(response.getBody()));
        assertNull(setup.verify(tokenFrom(response.getBody()), false));
    }

    @Test
    void googleAccountWithoutAuthoritativeEmailCannotBecomeSystemAdmin() {
        when(google.verify("outside-credential")).thenReturn(
                new GoogleIdentity.Account("outside-subject", "setup@outside.test", "Outside User", null));

        var response = controller.googleLogin(Map.of("credential", "outside-credential"), request);

        assertEquals(HttpStatus.FORBIDDEN, response.getStatusCode());
        verifyNoInteractions(users, campusTokens);
    }

    @Test
    void platformDemoAccountRequiresDemoModeAndTheSetupPassword() {
        var credentials = Map.of("email", "setup@evacsense.local", "password", "test-demo-password");
        assertEquals(HttpStatus.FORBIDDEN, controller.login(credentials, request).getStatusCode());

        ReflectionTestUtils.setField(campus, "demoAuth", true);
        var wrongPassword = Map.of("email", "setup@evacsense.local", "password", "wrong-password");
        assertEquals(HttpStatus.UNAUTHORIZED, controller.login(wrongPassword, request).getStatusCode());

        var response = controller.login(credentials, request);
        assertEquals(HttpStatus.OK, response.getStatusCode());
        String token = tokenFrom(response.getBody());
        assertEquals(Roles.SYSTEM_ADMIN, setup.verify(token, true).getRole());
        assertNull(setup.verify(token, false));
        verifyNoInteractions(users, campusTokens);
    }

    private String tokenFrom(Map<String, Object> body) {
        return (String) ((Map<?, ?>) body.get("session")).get("token");
    }
}
