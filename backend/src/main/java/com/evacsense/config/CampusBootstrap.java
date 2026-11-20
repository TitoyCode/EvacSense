package com.evacsense.config;

import com.evacsense.model.User;
import com.evacsense.repository.UserRepository;
import org.mindrot.jbcrypt.BCrypt;
import org.springframework.boot.CommandLineRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(name = "evacsense.campus.managed", havingValue = "true")
public class CampusBootstrap implements CommandLineRunner {
    private final UserRepository users;
    private final CampusSettings campus;

    public CampusBootstrap(UserRepository users, CampusSettings campus) {
        this.users = users;
        this.campus = campus;
    }

    @Override
    public void run(String... args) {
        if (users.count() != 0) return;
        String email = System.getenv("EVACSENSE_BOOTSTRAP_EMAIL");
        String password = System.getenv("EVACSENSE_BOOTSTRAP_PASSWORD");
        String name = System.getenv("EVACSENSE_BOOTSTRAP_NAME");
        if (!campus.accepts(email) || name == null || name.isBlank()
                || (campus.demoAuth() && (password == null || password.length() < 12))) {
            throw new IllegalStateException("An approved campus administrator is required to initialize this workspace.");
        }
        String hash = campus.demoAuth() ? BCrypt.hashpw(password, BCrypt.gensalt(12)) : null;
        users.save(new User("CAMPUS-ADMIN", name, email, hash,
                "Admin", "Campus administration", "active"));
    }
}
