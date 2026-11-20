package com.evacsense.controller;

import com.evacsense.model.PlanSubmission;
import com.evacsense.model.User;
import com.evacsense.repository.PlanSubmissionRepository;
import com.evacsense.repository.RoomRepository;
import com.evacsense.security.RequireRole;
import com.evacsense.security.Roles;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.util.Base64;
import java.util.Map;
import java.util.Optional;

@RestController
@RequestMapping("/api/plan-submissions")
public class PlanSubmissionController {
    private final PlanSubmissionRepository plans;
    private final RoomRepository rooms;

    public PlanSubmissionController(PlanSubmissionRepository plans, RoomRepository rooms) {
        this.plans = plans;
        this.rooms = rooms;
    }

    @RequireRole({Roles.ADMIN, Roles.SYSTEM_ADMIN})
    @GetMapping
    public Map<String, Object> list() {
        return Map.of("status", "success", "plans", plans.summaries());
    }

    @RequireRole(Roles.SYSTEM_ADMIN)
    @GetMapping("/pending")
    public Map<String, Object> pending() {
        return Map.of("status", "success", "count", plans.countByMappedAtIsNull());
    }

    @RequireRole(Roles.ADMIN)
    @PostMapping
    public ResponseEntity<Map<String, Object>> submit(@RequestParam String building, @RequestParam int floor,
            @RequestParam(defaultValue = "") String notes, @RequestParam MultipartFile file, HttpServletRequest request) throws IOException {
        String name = building.strip();
        if (name.isEmpty() || name.length() > 100 || Math.abs((long) floor) > 999 || notes.length() > 2000) {
            return error(400, "Enter a building name, a valid floor, and up to 2,000 characters of notes.");
        }
        if (file.isEmpty() || file.getSize() > 8L * 1024 * 1024) return error(400, "Attach a plan file up to 8 MB.");
        byte[] bytes = file.getBytes();
        String type = contentType(bytes);
        if (type.isEmpty()) return error(400, "Attach a PDF, PNG, JPEG, or WebP floor plan.");
        String filename = Optional.ofNullable(file.getOriginalFilename()).orElse("floor-plan");
        filename = filename.replaceAll("[\\p{Cntrl}/\\\\]", "_");
        if (filename.length() > 140) filename = filename.substring(0, 140);
        User author = (User) request.getAttribute("currentUser");
        PlanSubmission saved = plans.save(new PlanSubmission(name, floor, filename, type, author.getEmail(),
                notes.strip(), Base64.getEncoder().encodeToString(bytes)));
        return ResponseEntity.status(201).body(Map.of("status", "success", "id", saved.getId(), "message", "Floor plan submitted to the setup team."));
    }

    @RequireRole({Roles.ADMIN, Roles.SYSTEM_ADMIN})
    @GetMapping("/{id}")
    public ResponseEntity<Map<String, Object>> download(@PathVariable String id) {
        PlanSubmission plan = plans.findById(id).orElse(null);
        if (plan == null) return error(404, "Plan submission not found.");
        return ResponseEntity.ok(Map.of("status", "success", "filename", plan.getFilename(), "contentType", plan.getContentType(),
                "dataUrl", "data:" + plan.getContentType() + ";base64," + plan.getPayload()));
    }

    @RequireRole(Roles.SYSTEM_ADMIN)
    @PutMapping("/{id}/mapped")
    public ResponseEntity<Map<String, Object>> markMapped(@PathVariable String id) {
        PlanSubmission plan = plans.findById(id).orElse(null);
        if (plan == null) return error(404, "Plan submission not found.");
        if (rooms.findByFloor(plan.getFloor()).stream().noneMatch(room -> plan.getBuilding().equalsIgnoreCase(room.getBuilding()))) {
            return error(409, "Save spaces on the submitted floor before marking this plan mapped.");
        }
        plan.markMapped();
        plans.save(plan);
        return ResponseEntity.ok(Map.of("status", "success", "message", "Plan marked as mapped."));
    }

    @ExceptionHandler(MaxUploadSizeExceededException.class)
    public ResponseEntity<Map<String, Object>> uploadLimit() {
        return error(413, "Attach a plan file up to 8 MB.");
    }

    private String contentType(byte[] bytes) {
        if (bytes.length < 12) return "";
        if (bytes[0] == '%' && bytes[1] == 'P' && bytes[2] == 'D' && bytes[3] == 'F' && bytes[4] == '-') return "application/pdf";
        if (bytes[0] == (byte) 0x89 && bytes[1] == 'P' && bytes[2] == 'N' && bytes[3] == 'G') return "image/png";
        if (bytes[0] == (byte) 0xff && bytes[1] == (byte) 0xd8 && bytes[2] == (byte) 0xff) return "image/jpeg";
        if (bytes[0] == 'R' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == 'F'
                && bytes[8] == 'W' && bytes[9] == 'E' && bytes[10] == 'B' && bytes[11] == 'P') return "image/webp";
        return "";
    }

    private ResponseEntity<Map<String, Object>> error(int code, String message) {
        return ResponseEntity.status(code).body(Map.of("status", "error", "message", message));
    }
}
