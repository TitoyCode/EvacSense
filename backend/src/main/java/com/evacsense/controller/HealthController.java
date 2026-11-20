package com.evacsense.controller;

import org.springframework.boot.availability.ApplicationAvailability;
import org.springframework.boot.availability.ReadinessState;
import org.springframework.dao.DataAccessException;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
public class HealthController {
    private final ApplicationAvailability application;
    private final JdbcTemplate database;

    public HealthController(ApplicationAvailability application, JdbcTemplate database) {
        this.application = application;
        this.database = database;
    }

    @GetMapping("/api/health")
    public ResponseEntity<Map<String, String>> health() {
        if (application.getReadinessState() == ReadinessState.ACCEPTING_TRAFFIC) {
            try {
                database.queryForObject("select 1", Integer.class);
                return ResponseEntity.ok(Map.of("status", "success"));
            } catch (DataAccessException unavailable) {
                return ResponseEntity.status(503).body(Map.of("status", "unavailable"));
            }
        }
        return ResponseEntity.status(503).body(Map.of("status", "starting"));
    }
}
