package com.evacsense.service;

import com.evacsense.model.AccessPoint;
import com.evacsense.model.Room;
import com.evacsense.repository.AccessPointRepository;
import com.evacsense.repository.RoomRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import java.util.*;
import java.util.stream.Collectors;

@Service
public class PositioningService {
    private static final int DEMO_MIN_RSSI = -70;
    private static final int DEMO_MIN_LEAD_DB = 8;
    @Autowired private AccessPointRepository accessPointRepository;
    @Autowired private RoomRepository roomRepository;

    public static class ScanInput {
        private String macAddress;
        private Integer rssi;
        public ScanInput() {}
        public ScanInput(String macAddress, Integer rssi) { this.macAddress = macAddress; this.rssi = rssi; }
        public String getMacAddress() { return macAddress; }
        public void setMacAddress(String value) { macAddress = value; }
        public Integer getRssi() { return rssi; }
        public void setRssi(Integer value) { rssi = value; }
    }

    public static class PositionResult {
        public final float x, y;
        public final int floor, matchedAccessPoints;
        public final String building;
        public final String method;
        public PositionResult(float x, float y, int floor, String building, int count) {
            this(x, y, floor, building, count, "wifi-weighted-centroid");
        }
        private PositionResult(float x, float y, int floor, String building, int count, String method) {
            this.x = x; this.y = y; this.floor = floor; this.building = building; this.matchedAccessPoints = count;
            this.method = method;
        }
    }

    public record LocatedRoom(Room room, PositionResult position) {}
    private record Signal(AccessPoint ap, String building, double weight) {}
    private record RoomSignal(Room room, int rssi) {}
    private static String mac(String value) { return value == null ? "" : value.trim().toLowerCase(Locale.ROOT); }

    private Map<String, Integer> strongestMeasurements(List<ScanInput> scans) {
        Map<String, Integer> strongest = new HashMap<>();
        if (scans == null) return strongest;
        for (ScanInput scan : scans) {
            if (scan == null || scan.getRssi() == null || scan.getRssi() < -85 || scan.getRssi() > -20 || mac(scan.getMacAddress()).isEmpty()) continue;
            strongest.merge(mac(scan.getMacAddress()), scan.getRssi(), Math::max);
        }
        return strongest;
    }

    public LocatedRoom locateRoom(List<ScanInput> scans) {
        Map<String, Integer> strongest = strongestMeasurements(scans);
        if (strongest.isEmpty()) return null;
        List<Room> rooms = roomRepository.findAll();
        List<AccessPoint> anchors = accessPointRepository.findAll();
        PositionResult position = triangulate(strongest, rooms, anchors);
        Room room = position == null ? null : matchRoom(position.x, position.y, position.floor, position.building);
        return room == null ? locateDemoRoom(strongest, rooms, anchors) : new LocatedRoom(room, position);
    }

    /** Estimate from coordinate anchors on a single floor. */
    public PositionResult triangulateRSSI(List<ScanInput> scans) {
        Map<String, Integer> strongest = strongestMeasurements(scans);
        return strongest.isEmpty() ? null : triangulate(strongest, roomRepository.findAll(), accessPointRepository.findAll());
    }

    private PositionResult triangulate(Map<String, Integer> strongest, List<Room> rooms, List<AccessPoint> anchors) {
        List<Signal> signals = new ArrayList<>();
        Set<String> used = new HashSet<>();
        for (AccessPoint ap : anchors) {
            if (ap.getDemoRoomId() != null) continue;
            Integer rssi = strongest.get(mac(ap.getMacAddress()));
            if (rssi == null || ap.getFloor() == null || ap.getX() == null || ap.getY() == null
                    || !Float.isFinite(ap.getX()) || !Float.isFinite(ap.getY()) || !used.add(mac(ap.getMacAddress()))) continue;
            String building = ap.getBuilding();
            if (building == null || building.isBlank()) {
                // Legacy anchors can only be inferred when a floor belongs to one building.
                Set<String> names = rooms.stream().filter(r -> Objects.equals(r.getFloor(), ap.getFloor()) && !r.getId().startsWith("EXIT"))
                        .map(Room::getBuilding).filter(Objects::nonNull).collect(Collectors.toSet());
                if (names.size() != 1) continue;
                building = names.iterator().next();
            }
            final String selectedBuilding = building.trim();
            if (rooms.stream().noneMatch(r -> Objects.equals(r.getFloor(), ap.getFloor()) && selectedBuilding.equals(r.getBuilding()))) continue;
            signals.add(new Signal(ap, selectedBuilding, Math.pow(10, (rssi + 100) / 10.0)));
        }
        if (signals.isEmpty()) return null;
        Map<String, List<Signal>> groups = signals.stream().collect(Collectors.groupingBy(s -> s.building + "\n" + s.ap.getFloor()));
        List<Signal> group = groups.values().stream().max(Comparator.comparingDouble(g -> g.stream().mapToDouble(Signal::weight).sum())).orElseThrow();
        double weight = group.stream().mapToDouble(Signal::weight).sum();
        double total = signals.stream().mapToDouble(Signal::weight).sum();
        // Sparse or ambiguous signals must not create a fabricated position.
        if (group.size() < 3 || weight / total < .65 || !hasArea(group)) return null;
        float x = (float) (group.stream().mapToDouble(s -> s.ap.getX() * s.weight).sum() / weight);
        float y = (float) (group.stream().mapToDouble(s -> s.ap.getY() * s.weight).sum() / weight);
        Signal first = group.get(0);
        return new PositionResult(x, y, first.ap.getFloor(), first.building, group.size());
    }

    private LocatedRoom locateDemoRoom(Map<String, Integer> strongest, List<Room> rooms, List<AccessPoint> anchors) {
        Map<String, Room> roomsById = rooms.stream().collect(Collectors.toMap(Room::getId, room -> room));
        Map<String, RoomSignal> byRoom = new HashMap<>();
        for (AccessPoint anchor : anchors) {
            Integer rssi = strongest.get(mac(anchor.getMacAddress()));
            Room room = roomsById.get(anchor.getDemoRoomId());
            if (rssi == null || !canAssignDemoRadio(room)
                    || !room.getBuilding().equals(anchor.getBuilding()) || !room.getFloor().equals(anchor.getFloor())) continue;
            byRoom.merge(room.getId(), new RoomSignal(room, rssi), (a, b) -> a.rssi >= b.rssi ? a : b);
        }
        List<RoomSignal> ranked = byRoom.values().stream().sorted(Comparator.comparingInt(RoomSignal::rssi).reversed()).toList();
        if (ranked.size() < 2) return null;
        RoomSignal best = ranked.get(0), second = ranked.get(1);
        Room room = best.room;
        if (best.rssi < DEMO_MIN_RSSI || best.rssi - second.rssi < DEMO_MIN_LEAD_DB
                || !room.getBuilding().equals(second.room.getBuilding()) || !room.getFloor().equals(second.room.getFloor())) return null;
        PositionResult position = new PositionResult(center(room.getxMin(), room.getxMax()), center(room.getyMin(), room.getyMax()),
                room.getFloor(), room.getBuilding(), ranked.size(), "wifi-room-demo");
        return new LocatedRoom(room, position);
    }

    public static boolean canAssignDemoRadio(Room room) {
        return room != null && room.getId().startsWith("ROOM-") && room.getFloor() != null
                && room.getBuilding() != null && !room.getBuilding().isBlank()
                && validBounds(room.getxMin(), room.getxMax()) && validBounds(room.getyMin(), room.getyMax());
    }

    private static boolean validBounds(Float min, Float max) {
        return min != null && max != null && Float.isFinite(min) && Float.isFinite(max) && min < max;
    }

    public static float center(float min, float max) {
        return (float) (((double) min + max) / 2);
    }

    private boolean hasArea(List<Signal> group) {
        AccessPoint a = group.get(0).ap;
        for (int i = 1; i < group.size(); i++) for (int j = i + 1; j < group.size(); j++) {
            AccessPoint b = group.get(i).ap, c = group.get(j).ap;
            if (Math.abs((b.getX() - a.getX()) * (c.getY() - a.getY()) - (b.getY() - a.getY()) * (c.getX() - a.getX())) > .0001) return true;
        }
        return false;
    }

    public Room matchRoom(float x, float y, int floor, String building) {
        if (!Float.isFinite(x) || !Float.isFinite(y) || building == null) return null;
        return roomRepository.findByFloor(floor).stream().filter(r -> building.equals(r.getBuilding()))
                .filter(r -> r.getxMin() != null && r.getxMax() != null && r.getyMin() != null && r.getyMax() != null)
                .filter(r -> x >= r.getxMin() && x <= r.getxMax() && y >= r.getyMin() && y <= r.getyMax())
                // Specific room/stair footprints win over broad hallway rectangles.
                .min(Comparator.<Room>comparingInt(r -> r.getId().startsWith("CORRIDOR") ? 1 : 0)
                        .thenComparingDouble(r -> (r.getxMax() - r.getxMin()) * (r.getyMax() - r.getyMin())).thenComparing(Room::getId)).orElse(null);
    }
}
