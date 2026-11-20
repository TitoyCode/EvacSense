package com.evacsense.controller;

import com.evacsense.model.*;
import com.evacsense.repository.AccessPointRepository;
import com.evacsense.repository.RoomRepository;
import com.evacsense.security.RequireRole;
import com.evacsense.service.PathfindingService;
import com.evacsense.service.PositioningService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import java.time.Instant;
import java.util.*;

@RestController
@RequestMapping("/api/nav")
public class IndoorNavigationController {
    @Autowired private PositioningService positioning;
    @Autowired private PathfindingService pathfinding;
    @Autowired private DrillController drills;
    @Autowired private AccessPointRepository anchors;
    @Autowired private RoomRepository rooms;

    @RequireRole({"Student", "Teacher"})
    @PostMapping("/locate")
    public ResponseEntity<Map<String, Object>> locate(@RequestBody Map<String, List<PositioningService.ScanInput>> body, HttpServletRequest request) {
        List<PositioningService.ScanInput> scans = body.get("scans");
        if (scans != null && scans.size() > 256) return ResponseEntity.badRequest().body(Map.of("status", "error", "message", "Too many Wi-Fi measurements."));
        Map<String, Object> result = new HashMap<>();
        result.put("status", "success"); result.put("location", null); result.put("route", null);
        PositioningService.LocatedRoom fix = positioning.locateRoom(scans);
        if (fix == null) {
            result.put("message", "Waiting for a reliable indoor signal from mapped campus access points.");
            return ResponseEntity.ok(result);
        }
        Room space = fix.room();
        PositioningService.PositionResult point = fix.position();
        Map<String, Object> location = new HashMap<>();
        location.put("roomId", space.getId()); location.put("name", space.getName());
        location.put("building", point.building); location.put("floor", point.floor);
        location.put("x", point.x); location.put("y", point.y); location.put("status", "estimated");
        location.put("method", point.method); location.put("matchedAccessPoints", point.matchedAccessPoints);
        location.put("observedAt", Instant.now().toString());
        result.put("location", location);
        drills.recordAutomaticLocation((User) request.getAttribute("currentUser"), space);
        PathfindingService.PathResult route;
        try { route = pathfinding.computeShortestPath(space.getId()); }
        catch (RuntimeException ex) { route = null; }
        result.put("route", route);
        if (route == null) result.put("message", "No available mapped evacuation route. Contact a marshal if you need assistance.");
        return ResponseEntity.ok(result);
    }

    @RequireRole("System Admin")
    @GetMapping("/access-points")
    public Map<String, Object> getAccessPoints() { return Map.of("status", "success", "accessPoints", anchors.findAll()); }

    @RequireRole("System Admin")
    @PutMapping("/access-points/{id}")
    public ResponseEntity<Map<String, Object>> saveAccessPoint(@PathVariable String id, @RequestBody AccessPoint ap) {
        if (!id.matches("[A-Z0-9_-]+") || ap.getMacAddress() == null || !ap.getMacAddress().matches("(?i)([0-9a-f]{2}:){5}[0-9a-f]{2}")) {
            return ResponseEntity.badRequest().body(Map.of("status", "error", "message", "Enter a radio code and its Wi-Fi BSSID."));
        }
        if (ap.getDemoRoomId() != null) {
            Room room = rooms.findById(ap.getDemoRoomId()).orElse(null);
            if (!PositioningService.canAssignDemoRadio(room)) {
                return ResponseEntity.badRequest().body(Map.of("status", "error", "message", "Choose a saved room with valid map boundaries."));
            }
            ap.setBuilding(room.getBuilding());
            ap.setFloor(room.getFloor());
            ap.setX(PositioningService.center(room.getxMin(), room.getxMax()));
            ap.setY(PositioningService.center(room.getyMin(), room.getyMax()));
        } else {
            if (ap.getFloor() == null || ap.getBuilding() == null || ap.getBuilding().isBlank() || ap.getX() == null || ap.getY() == null
                    || !Float.isFinite(ap.getX()) || !Float.isFinite(ap.getY())) {
                return ResponseEntity.badRequest().body(Map.of("status", "error", "message", "Provide a building, floor, and finite plan coordinates."));
            }
            ap.setBuilding(ap.getBuilding().trim());
            if (rooms.findByFloor(ap.getFloor()).stream().noneMatch(r -> ap.getBuilding().equals(r.getBuilding()))) {
                return ResponseEntity.badRequest().body(Map.of("status", "error", "message", "Choose a building and floor saved in the map."));
            }
        }
        ap.setId(id); ap.setMacAddress(ap.getMacAddress().toLowerCase(Locale.ROOT));
        ap.setSsid(ap.getSsid() == null ? "" : ap.getSsid().trim());
        if (anchors.findAll().stream().anyMatch(a -> !id.equals(a.getId()) && ap.getMacAddress().equalsIgnoreCase(a.getMacAddress()))) return ResponseEntity.status(409).body(Map.of("status", "error", "message", "This Wi-Fi radio is already mapped."));
        anchors.save(ap);
        return ResponseEntity.ok(Map.of("status", "success", "accessPoint", ap));
    }
}
