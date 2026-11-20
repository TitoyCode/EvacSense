package com.evacsense.config;

import com.evacsense.security.Roles;
import org.springframework.boot.CommandLineRunner;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

@Component
public class CampusRoleMigration implements CommandLineRunner {
    private final JdbcTemplate database;

    public CampusRoleMigration(JdbcTemplate database) { this.database = database; }

    @Override
    public void run(String... args) {
        database.update("UPDATE users SET role = ? WHERE role = ?", Roles.ADMIN, Roles.SYSTEM_ADMIN);
    }
}
