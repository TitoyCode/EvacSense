package com.evacsense.controller;

import com.evacsense.config.CitCampusPlans;
import com.evacsense.model.Edge;
import com.evacsense.model.FloorPlan;
import com.evacsense.model.Room;
import com.evacsense.repository.EdgeRepository;
import com.evacsense.repository.FloorPlanRepository;
import com.evacsense.repository.RoomRepository;
import com.evacsense.security.RequireRole;
import com.evacsense.service.PathfindingService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.bind.annotation.*;

import java.io.IOException;
import java.util.*;

@RestController
@RequestMapping("/api")
public class NavigationController {
    @Autowired private RoomRepository roomRepository;
    @Autowired private EdgeRepository edgeRepository;
    @Autowired private PathfindingService pathfindingService;
    @Autowired private DrillController drillController;
    @Autowired private FloorPlanRepository floorPlans;
    @Autowired private CitCampusPlans citPlans;

    public record FloorImage(int floor, String image) {}
    public record BuildingSetup(String building, List<FloorImage> floors, List<Room> spaces, List<Edge> links) {}

    @RequireRole({"Admin", "Drill Coordinator", "Teacher", "Student", "System Admin"})
    @GetMapping("/nav/floor-plan")
    public ResponseEntity<Map<String, Object>> floorPlan(@RequestParam String building, @RequestParam int floor,
                                                        @RequestParam(defaultValue = "false") boolean reference) throws IOException {
        String photo = reference ? citPlans.image(building, floor) : "";
        if (photo.isEmpty()) {
            Optional<FloorPlan> saved = floorPlans.findByBuildingAndFloor(building, floor);
            if (saved.isPresent()) return ResponseEntity.ok(Map.of("status", "success", "image", saved.get().getImage()));
            if (!reference) photo = citPlans.image(building, floor);
        }
        return ResponseEntity.ok(Map.of("status", "success", "image", photo, "citReference", !photo.isEmpty()));
    }

    @RequireRole("System Admin")
    @PostMapping("/nav/building-setup")
    @Transactional
    public ResponseEntity<Map<String, Object>> setupBuilding(@RequestBody BuildingSetup setup) {
        String building = setup.building() == null ? "" : setup.building().trim();
        if (building.isEmpty() || building.length() > 100 || setup.floors() == null || setup.floors().isEmpty()
                || setup.floors().size() > 20 || setup.spaces() == null || setup.spaces().size() > 500
                || setup.links() == null || setup.links().size() > 1500) {
            return error(HttpStatus.BAD_REQUEST, "Enter a building name and configure 1 to 20 floors.");
        }
        if (roomRepository.findAll().stream().anyMatch(room -> building.equalsIgnoreCase(room.getBuilding()))) {
            return error(HttpStatus.CONFLICT, "A map already exists for this building. Open the map editor to update it.");
        }
        Set<Integer> floorNumbers = new TreeSet<>();
        long totalImageLength = 0;
        for (FloorImage floor : setup.floors()) {
            if (floor == null || !floorNumbers.add(floor.floor()) || !validImage(floor.image())) {
                return error(HttpStatus.BAD_REQUEST, "Upload one valid PNG, JPEG, or WebP image for each distinct floor.");
            }
            totalImageLength += floor.image().length();
        }
        if (totalImageLength > 12_000_000) return error(HttpStatus.BAD_REQUEST, "Use smaller floor images. The combined image limit is about 9 MB.");
        Map<String, Room> spaces = new HashMap<>();
        Set<Integer> populatedFloors = new HashSet<>();
        Set<String> exits = new HashSet<>();
        for (Room space : setup.spaces()) {
            if (space == null) return error(HttpStatus.BAD_REQUEST, "A space is missing.");
            space.setBuilding(building);
            String validation = validateNode(space);
            if (validation != null) return error(HttpStatus.BAD_REQUEST, validation);
            if (!space.getId().matches("(ROOM|CORRIDOR|STAIR|EXIT)-[A-Z0-9_-]{1,64}")
                    || !floorNumbers.contains(space.getFloor()) || spaces.putIfAbsent(space.getId(), space) != null
                    || space.getName().length() > 120) {
                return error(HttpStatus.BAD_REQUEST, "Choose a unique code, name, and configured floor for every space.");
            }
            if (space.getId().startsWith("ROOM-") && space.getDoorX() == null) {
                return error(HttpStatus.BAD_REQUEST, "Mark the evacuation doorway for " + space.getName() + ".");
            }
            if (space.getId().startsWith("EXIT-")) exits.add(space.getId());
            else populatedFloors.add(space.getFloor());
        }
        if (!populatedFloors.containsAll(floorNumbers) || exits.isEmpty() || spaces.keySet().stream().noneMatch(id -> id.startsWith("ROOM-"))) {
            return error(HttpStatus.BAD_REQUEST, "Mark spaces on each floor, including at least one room and one assembly destination.");
        }
        if (roomRepository.findAllById(spaces.keySet()).size() != 0) {
            return error(HttpStatus.CONFLICT, "A space code is already in use in this campus.");
        }
        List<Integer> orderedFloors = new ArrayList<>(floorNumbers);
        Map<String, Set<String>> adjacency = new HashMap<>();
        spaces.keySet().forEach(id -> adjacency.put(id, new HashSet<>()));
        List<Edge> links = new ArrayList<>();
        for (Edge link : setup.links()) {
            if (link == null) return error(HttpStatus.BAD_REQUEST, "A pathway is missing.");
            String from = link.getFromNodeId(), to = link.getToNodeId();
            Room start = spaces.get(from), end = spaces.get(to);
            if (start == null || end == null || from.equals(to) || link.getWeight() == null
                    || !Float.isFinite(link.getWeight()) || link.getWeight() <= 0 || !adjacency.get(from).add(to)) {
                return error(HttpStatus.BAD_REQUEST, "Each pathway must join two distinct marked spaces once and have a positive cost.");
            }
            if (!start.getFloor().equals(end.getFloor())
                    && (!from.startsWith("STAIR-") || !to.startsWith("STAIR-")
                    || Math.abs(orderedFloors.indexOf(start.getFloor()) - orderedFloors.indexOf(end.getFloor())) != 1)) {
                return error(HttpStatus.BAD_REQUEST, "Connect floors through paired stair landings on adjacent configured floors.");
            }
            adjacency.get(to).add(from);
            links.add(new Edge(from, to, link.getWeight(), false));
        }
        Set<String> reachable = new HashSet<>(exits);
        Deque<String> remaining = new ArrayDeque<>(exits);
        while (!remaining.isEmpty()) {
            for (String next : adjacency.get(remaining.removeFirst())) if (reachable.add(next)) remaining.addLast(next);
        }
        if (reachable.size() < spaces.size()) {
            String missing = spaces.values().stream().filter(space -> !reachable.contains(space.getId())).map(Room::getName).sorted().findFirst().orElse("");
            return error(HttpStatus.BAD_REQUEST, "Connect " + missing + " to a path that reaches an assembly destination.");
        }
        roomRepository.saveAll(spaces.values());
        edgeRepository.saveAll(links);
        floorPlans.saveAll(setup.floors().stream().map(floor -> new FloorPlan(building, floor.floor(), floor.image())).toList());
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCommit() { broadcastMapChange(); }
        });
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("status", "success", "building", building));
    }

    private boolean validImage(String image) {
        if (image == null || image.length() > 2_000_000) return false;
        int separator = image.indexOf(',');
        if (separator < 0) return false;
        try {
            byte[] bytes = Base64.getDecoder().decode(image.substring(separator + 1));
            if (bytes.length < 12) return false;
            return switch (image.substring(0, separator)) {
                case "data:image/png;base64" -> bytes[0] == (byte) 0x89 && bytes[1] == 'P' && bytes[2] == 'N' && bytes[3] == 'G';
                case "data:image/jpeg;base64" -> bytes[0] == (byte) 0xff && bytes[1] == (byte) 0xd8 && bytes[2] == (byte) 0xff;
                case "data:image/webp;base64" -> bytes[0] == 'R' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == 'F'
                        && bytes[8] == 'W' && bytes[9] == 'E' && bytes[10] == 'B' && bytes[11] == 'P';
                default -> false;
            };
        } catch (IllegalArgumentException invalidBase64) {
            return false;
        }
    }

    @RequireRole({"Admin", "Drill Coordinator", "Teacher", "Student", "System Admin"})
    @GetMapping("/nav/nodes")
    public ResponseEntity<Map<String, Object>> getNodes() {
        return ResponseEntity.ok(Map.of("status", "success", "nodes", roomRepository.findAll(), "citDirectory", citPlans.available()));
    }

    @RequireRole("System Admin")
    @PostMapping("/nav/nodes")
    public ResponseEntity<Map<String, Object>> createNode(@RequestBody Room node) {
        String validation = validateNode(node);
        if (validation != null) return error(HttpStatus.BAD_REQUEST, validation);
        if (roomRepository.existsById(node.getId())) return error(HttpStatus.CONFLICT, "A space with this code already exists.");
        node.setName(node.getName().trim());
        node.setBuilding(node.getBuilding().trim());
        roomRepository.save(node);
        broadcastMapChange();
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("status", "success", "node", node, "message", "Building space saved."));
    }

    @RequireRole("System Admin")
    @PutMapping("/nav/nodes/{id}")
    public ResponseEntity<Map<String, Object>> updateNode(@PathVariable String id, @RequestBody Room update) {
        if (update.getId() != null && !id.equals(update.getId())) return error(HttpStatus.BAD_REQUEST, "A space code cannot be changed.");
        update.setId(id);
        String validation = validateNode(update);
        if (validation != null) return error(HttpStatus.BAD_REQUEST, validation);
        Optional<Room> existing = roomRepository.findById(id);
        if (existing.isEmpty()) return error(HttpStatus.NOT_FOUND, "Building space not found.");
        Room node = existing.get();
        node.setName(update.getName().trim()); node.setBuilding(update.getBuilding().trim()); node.setFloor(update.getFloor());
        node.setxMin(update.getxMin()); node.setxMax(update.getxMax());
        node.setyMin(update.getyMin()); node.setyMax(update.getyMax());
        node.setDoorX(update.getDoorX()); node.setDoorY(update.getDoorY());
        roomRepository.save(node);
        broadcastMapChange();
        return ResponseEntity.ok(Map.of("status", "success", "node", node, "message", "Building geometry updated."));
    }

    private String validateNode(Room node) {
        if (node.getId() == null || !node.getId().matches("[A-Z0-9_-]+")) return "Use an uppercase space code containing letters, numbers, hyphens, or underscores.";
        if (node.getName() == null || node.getName().isBlank() || node.getBuilding() == null || node.getBuilding().isBlank() || node.getFloor() == null) return "Name, building, and floor are required.";
        Float[] coordinates = { node.getxMin(), node.getxMax(), node.getyMin(), node.getyMax() };
        for (Float coordinate : coordinates) if (coordinate == null || !Float.isFinite(coordinate)) return "All four plan boundaries must be finite numbers.";
        if (node.getxMin() >= node.getxMax() || node.getyMin() >= node.getyMax()) return "Maximum coordinates must be greater than minimum coordinates.";
        if (node.getDoorX() != null || node.getDoorY() != null) {
            Float x = node.getDoorX(), y = node.getDoorY();
            if (x == null || y == null || !Float.isFinite(x) || !Float.isFinite(y)) return "Provide both doorway coordinates as finite numbers.";
            float tolerance = 0.001f;
            boolean within = x >= node.getxMin() - tolerance && x <= node.getxMax() + tolerance
                    && y >= node.getyMin() - tolerance && y <= node.getyMax() + tolerance;
            boolean onWall = Math.abs(x - node.getxMin()) <= tolerance || Math.abs(x - node.getxMax()) <= tolerance
                    || Math.abs(y - node.getyMin()) <= tolerance || Math.abs(y - node.getyMax()) <= tolerance;
            if (!within || !onWall) return "Place the doorway on the boundary of the space.";
        }
        return null;
    }

    @RequireRole({"Admin", "Drill Coordinator", "Teacher", "Student", "System Admin"})
    @GetMapping("/nav/edges")
    public ResponseEntity<Map<String, Object>> getEdges() {
        return ResponseEntity.ok(Map.of("status", "success", "edges", edgeRepository.findAll()));
    }

    @RequireRole("System Admin")
    @PostMapping("/nav/edges")
    public ResponseEntity<Map<String, Object>> createEdge(@RequestBody Edge edge) {
        String from = edge.getFromNodeId(), to = edge.getToNodeId();
        if (from == null || to == null || from.equals(to)) return error(HttpStatus.BAD_REQUEST, "Choose two different spaces to connect.");
        if (edge.getWeight() == null || !Float.isFinite(edge.getWeight()) || edge.getWeight() <= 0) return error(HttpStatus.BAD_REQUEST, "Route cost must be a finite positive number.");
        if (!roomRepository.existsById(from) || !roomRepository.existsById(to)) return error(HttpStatus.NOT_FOUND, "One or both spaces no longer exist.");
        boolean duplicate = edgeRepository.findAll().stream().anyMatch(e ->
                (from.equals(e.getFromNodeId()) && to.equals(e.getToNodeId())) || (to.equals(e.getFromNodeId()) && from.equals(e.getToNodeId())));
        if (duplicate) return error(HttpStatus.CONFLICT, "These spaces are already connected.");
        Edge saved = edgeRepository.save(new Edge(from, to, edge.getWeight(), false));
        broadcastMapChange();
        return ResponseEntity.status(HttpStatus.CREATED).body(Map.of("status", "success", "edge", saved, "message", "Pathway connection saved."));
    }

    @RequireRole({"Admin", "Drill Coordinator"})
    @PostMapping("/nav/block")
    public ResponseEntity<Map<String, Object>> toggleBlockage(@RequestBody Map<String, Object> body) {
        if (!(body.get("edgeId") instanceof Number edgeId) || !(body.get("isBlocked") instanceof Boolean blocked)
                || !Double.isFinite(edgeId.doubleValue()) || edgeId.doubleValue() != edgeId.intValue()) return error(HttpStatus.BAD_REQUEST, "A valid edgeId and isBlocked value are required.");
        Optional<Edge> existing = edgeRepository.findById(edgeId.intValue());
        if (existing.isEmpty()) return error(HttpStatus.NOT_FOUND, "Pathway connection not found.");
        Edge edge = existing.get(); edge.setIsBlocked(blocked); edgeRepository.save(edge);
        broadcastMapChange();
        return ResponseEntity.ok(Map.of("status", "success", "edge", edge, "message", blocked ? "Pathway blocked. Routes will be recalculated." : "Pathway reopened. Routes will be recalculated."));
    }

    @RequireRole({"Admin", "Drill Coordinator", "Teacher", "Student", "System Admin"})
    @GetMapping("/nav/route")
    public ResponseEntity<Map<String, Object>> getEvacuationRoute(@RequestParam String origin) {
        if (origin == null || origin.isBlank()) return error(HttpStatus.BAD_REQUEST, "Choose a starting space.");
        if (!roomRepository.existsById(origin)) return error(HttpStatus.NOT_FOUND, "Starting space not found.");
        try {
            PathfindingService.PathResult route = pathfindingService.computeShortestPath(origin);
            if (route == null) return error(HttpStatus.NOT_FOUND, "No unblocked route to an assembly area is available. Follow the safety marshal's directions.");
            return ResponseEntity.ok(Map.of("status", "success", "route", route));
        } catch (RuntimeException e) {
            return error(HttpStatus.UNPROCESSABLE_ENTITY, "A route could not be calculated. Check that the map has connected assembly destinations and valid pathway costs.");
        }
    }

    private void broadcastMapChange() {
        drillController.triggerSSEBroadcast(Map.of("status", "success", "type", "route_recompute"));
    }

    private ResponseEntity<Map<String, Object>> error(HttpStatus status, String message) {
        return ResponseEntity.status(status).body(Map.of("status", "error", "message", message));
    }
}
