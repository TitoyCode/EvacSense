package com.evacsense.config;

import org.springframework.boot.CommandLineRunner;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.io.IOException;
import java.util.Base64;

@Component
public class CitCampusPlans implements CommandLineRunner {
    public static final String BUILDING = "Dr. Nicolas G. Escario Sr. Building";
    public static final String LEGACY_BUILDING = "NGE Building";
    private final CampusSettings campus;
    private final JdbcTemplate database;

    public CitCampusPlans(CampusSettings campus, JdbcTemplate database) {
        this.campus = campus;
        this.database = database;
    }

    public boolean available() { return campus.hasCitDirectory(); }

    @Override
    @Transactional
    public void run(String... args) {
        if (!campus.hasCitDirectory()) return;
        database.update("UPDATE rooms SET building = ? WHERE building = ?", BUILDING, LEGACY_BUILDING);
        database.update("UPDATE access_points SET building = ? WHERE building = ?", BUILDING, LEGACY_BUILDING);
        database.update("""
                UPDATE floor_plans SET building = ? WHERE building = ?
                AND floor NOT IN (SELECT floor FROM floor_plans WHERE building = ?)
                """, BUILDING, LEGACY_BUILDING, BUILDING);
    }

    public String image(String building, int floor) throws IOException {
        if (!campus.hasCitDirectory() || !(BUILDING.equals(building) || LEGACY_BUILDING.equals(building))
                || floor < 1 || floor > 4) return "";
        ClassPathResource photo = new ClassPathResource("cit-plans/floor-" + floor + ".png");
        try (var input = photo.getInputStream()) {
            return "data:image/png;base64," + Base64.getEncoder().encodeToString(input.readAllBytes());
        }
    }
}
