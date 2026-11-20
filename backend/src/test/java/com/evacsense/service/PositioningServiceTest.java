package com.evacsense.service;
import com.evacsense.model.*;
import com.evacsense.repository.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.*;
import org.mockito.junit.jupiter.MockitoExtension;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class PositioningServiceTest {
    @Mock AccessPointRepository accessPoints;
    @Mock RoomRepository rooms;
    @InjectMocks PositioningService service;
    private Room room(String id, int floor, String building) { return new Room(id, id, floor, building, 0f, 20f, 0f, 20f); }
    private AccessPoint anchor(String mac, float x, float y, int floor, String building) {
        AccessPoint ap = new AccessPoint(mac, mac, "Campus", x, y, floor); ap.setBuilding(building); return ap;
    }
    private List<AccessPoint> triangle(String prefix, int floor, String building) { return List.of(anchor(prefix+"A",0,0,floor,building),anchor(prefix+"B",10,0,floor,building),anchor(prefix+"C",0,10,floor,building)); }
    private List<PositioningService.ScanInput> scans(List<AccessPoint> aps, int rssi) { return aps.stream().map(a -> new PositioningService.ScanInput(a.getMacAddress(),rssi)).toList(); }
    @Test void estimatesFromRegisteredCoordinatesAndNormalizesRadioIds() {
        List<AccessPoint> aps = triangle("AP-",4,"Science");
        when(accessPoints.findAll()).thenReturn(aps); when(rooms.findAll()).thenReturn(List.of(room("WARD",4,"Science")));
        var result = service.triangulateRSSI(List.of(new PositioningService.ScanInput(" ap-a ",-50),new PositioningService.ScanInput("AP-B",-50),new PositioningService.ScanInput("AP-C",-50)));
        assertNotNull(result); assertEquals(4,result.floor); assertEquals("Science",result.building);
        assertEquals(10f/3,result.x,.001); assertEquals(3,result.matchedAccessPoints);
    }
    @Test void rejectsSparseAndDuplicateSignals() {
        List<AccessPoint> aps = triangle("AP-",1,"Science");
        when(accessPoints.findAll()).thenReturn(aps); when(rooms.findAll()).thenReturn(List.of(room("LAB",1,"Science")));
        assertNull(service.triangulateRSSI(List.of(new PositioningService.ScanInput("AP-A",-50),new PositioningService.ScanInput("AP-A",-40),new PositioningService.ScanInput("AP-B",-55))));
    }
    @Test void rejectsInvalidAndWeakMeasurements() {
        assertNull(service.triangulateRSSI(Arrays.asList(null,new PositioningService.ScanInput("AP",null),new PositioningService.ScanInput("AP",-100),new PositioningService.ScanInput("AP",0))));
        verifyNoInteractions(accessPoints,rooms);
    }
    @Test void choosesTheDominantFloorInsteadOfTheFirstStoredAnchor() {
        List<AccessPoint> lower = triangle("L",1,"Science"), upper = triangle("U",4,"Science");
        List<AccessPoint> all = new ArrayList<>(lower); all.addAll(upper);
        when(accessPoints.findAll()).thenReturn(all); when(rooms.findAll()).thenReturn(List.of(room("LOW",1,"Science"),room("UP",4,"Science")));
        List<PositioningService.ScanInput> input = new ArrayList<>(scans(lower,-80)); input.addAll(scans(upper,-50));
        assertEquals(4,service.triangulateRSSI(input).floor);
    }
    @Test void rejectsAmbiguousBuildingsAndCollinearAnchors() {
        List<AccessPoint> a = triangle("A",1,"Science"), b = triangle("B",1,"Library");
        List<AccessPoint> all = new ArrayList<>(a); all.addAll(b);
        when(accessPoints.findAll()).thenReturn(all); when(rooms.findAll()).thenReturn(List.of(room("LAB",1,"Science"),room("READ",1,"Library")));
        assertNull(service.triangulateRSSI(scans(all,-50)));
        when(accessPoints.findAll()).thenReturn(List.of(anchor("A",0,0,1,"Science"),anchor("B",10,0,1,"Science"),anchor("C",20,0,1,"Science")));
        assertNull(service.triangulateRSSI(List.of(new PositioningService.ScanInput("A",-50),new PositioningService.ScanInput("B",-50),new PositioningService.ScanInput("C",-50))));
    }
    @Test void matchesActualRoomAndBuildingBeforeOverlappingHallway() {
        Room hall=room("CORRIDOR-1",1,"Science"), lab=new Room("LAB", "Lab",1,"Science",0f,5f,0f,5f), other=room("OTHER",1,"Library");
        when(rooms.findByFloor(1)).thenReturn(List.of(hall,other,lab));
        assertEquals("LAB",service.matchRoom(3,3,1,"Science").getId());
        assertEquals("CORRIDOR-1",service.matchRoom(10,10,1,"Science").getId());
        assertNull(service.matchRoom(30,30,1,"Science"));
    }
    @Test void demoRoomChangesOnlyWhenTheOtherRouterClearlyWins() {
        Room a = room("ROOM-A", 1, "Science");
        Room b = new Room("ROOM-B", "Room B", 1, "Science", 20f, 40f, 0f, 20f);
        AccessPoint first = anchor("A", 10, 10, 1, "Science");
        AccessPoint second = anchor("B", 30, 10, 1, "Science");
        first.setDemoRoomId(a.getId());
        second.setDemoRoomId(b.getId());
        when(rooms.findAll()).thenReturn(List.of(a, b));
        when(accessPoints.findAll()).thenReturn(List.of(first, second));

        var firstFix = service.locateRoom(pair(-50, -65));
        assertEquals(a, firstFix.room());
        assertEquals("wifi-room-demo", firstFix.position().method);
        assertEquals(10f, firstFix.position().x);
        assertEquals(b, service.locateRoom(pair(-65, -50)).room());
        assertNull(service.locateRoom(pair(-55, -60)));
        assertNull(service.locateRoom(pair(-71, -85)));
        assertNull(service.locateRoom(pair(-50, -86)));
        assertNull(service.triangulateRSSI(pair(-50, -65)));

        second.setDemoRoomId(a.getId());
        assertNull(service.locateRoom(pair(-50, -65)));
    }

    private List<PositioningService.ScanInput> pair(int signalA, int signalB) {
        return List.of(new PositioningService.ScanInput("A", signalA), new PositioningService.ScanInput("B", signalB));
    }
}
