package com.evacsense.controller;
import com.evacsense.model.*;
import com.evacsense.repository.*;
import com.evacsense.service.*;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.*;
import org.mockito.junit.jupiter.MockitoExtension;
import java.util.*;
import org.springframework.test.util.ReflectionTestUtils;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class IndoorNavigationControllerTest {
    @Mock PositioningService positioning;
    @Mock PathfindingService pathfinding;
    @Mock DrillController drills;
    @Mock AccessPointRepository anchors;
    @Mock RoomRepository rooms;
    @Mock HttpServletRequest request;
    @InjectMocks IndoorNavigationController controller;
    @Test void unavailableSignalsNeverProduceAFabricatedRoomOrRoute() {
        var response=controller.locate(Map.of("scans",List.of()),request).getBody();
        assertNull(response.get("location")); assertNull(response.get("route")); verifyNoInteractions(pathfinding,drills);
    }
    @Test void automaticallyRoutesFromTheDetectedRoomWithoutStudentInput() {
        var fix=new PositioningService.PositionResult(5,4,8,"Science",3);
        Room room=new Room("LAB-8","Lab 8",8,"Science",0f,10f,0f,8f);
        when(positioning.locateRoom(any())).thenReturn(new PositioningService.LocatedRoom(room, fix));
        var response=controller.locate(Map.of("scans",List.of()),request).getBody();
        assertEquals("LAB-8",((Map<?,?>)response.get("location")).get("roomId"));
        verify(pathfinding).computeShortestPath("LAB-8");
    }
    @Test void validatesAnchorConfigurationAndRejectsDuplicateRadios() {
        AccessPoint ap=new AccessPoint("AP","aa:bb:cc:dd:ee:ff","Campus",1f,2f,8); ap.setBuilding("Science");
        when(rooms.findByFloor(8)).thenReturn(List.of(new Room("LAB-8","Lab 8",8,"Science",0f,10f,0f,8f)));
        AccessPoint duplicate=new AccessPoint("EXISTING","aa:bb:cc:dd:ee:ff","Campus",1f,2f,8);
        when(anchors.findAll()).thenReturn(List.of(duplicate));
        assertEquals(409,controller.saveAccessPoint("AP",ap).getStatusCode().value());
        verify(anchors,never()).save(any());
        ap.setX(Float.NaN); assertEquals(400,controller.saveAccessPoint("AP",ap).getStatusCode().value());
    }
    @Test void demoRadioUsesOnlyTheSelectedMappedRoom() {
        Room room = new Room("ROOM-DEMO", "Demo room", 2, "Science", 10f, 20f, 20f, 40f);
        AccessPoint radio = new AccessPoint();
        radio.setMacAddress("AA:BB:CC:DD:EE:FF");
        radio.setDemoRoomId(room.getId());
        when(rooms.findById(room.getId())).thenReturn(Optional.of(room));
        assertEquals(200, controller.saveAccessPoint("DEMO-A", radio).getStatusCode().value());
        assertEquals("Science", radio.getBuilding());
        assertEquals(2, radio.getFloor());
        assertEquals(15f, radio.getX());
        assertEquals(30f, radio.getY());
        verify(anchors).save(radio);
    }
    @Test void radioMovementAutomaticallyChangesTheRouteOriginAndFloor() {
        List<Room> plan = List.of(new Room("ROOM-UP", "Upper room",4,"Science",0f,10f,0f,8f),
                new Room("STAIR-UP","Upper stairs",4,"Science",10f,14f,0f,8f),
                new Room("STAIR-DOWN","Ground stairs",1,"Science",10f,14f,0f,8f),
                new Room("EXIT-FIELD","Assembly field",1,"Campus",-20f,-10f,0f,8f));
        List<AccessPoint> radios = new ArrayList<>();
        float[][] points = {{0,0},{9,0},{0,7},{10,0},{14,0},{10,8}};
        for (int i=0;i<points.length;i++) {
            AccessPoint ap=new AccessPoint("AP-"+i,"radio-"+i,"Campus",points[i][0],points[i][1],i<3?4:1);
            ap.setBuilding("Science"); radios.add(ap);
        }
        RoomRepository map=mock(RoomRepository.class); AccessPointRepository wifi=mock(AccessPointRepository.class); EdgeRepository graph=mock(EdgeRepository.class);
        when(map.findAll()).thenReturn(plan); when(map.findByFloor(anyInt())).thenAnswer(invocation -> plan.stream().filter(r -> r.getFloor().equals(invocation.getArgument(0))).toList());
        when(wifi.findAll()).thenReturn(radios);
        List<Edge> links=List.of(new Edge("ROOM-UP","STAIR-UP",1f,false),new Edge("STAIR-UP","STAIR-DOWN",1f,false),new Edge("STAIR-DOWN","EXIT-FIELD",1f,false));
        for(int i=0;i<links.size();i++) links.get(i).setId(i+1);
        when(graph.findByIsBlocked(false)).thenReturn(links);
        PositioningService positions=new PositioningService(); ReflectionTestUtils.setField(positions,"roomRepository",map); ReflectionTestUtils.setField(positions,"accessPointRepository",wifi);
        PathfindingService paths=new PathfindingService(); ReflectionTestUtils.setField(paths,"roomRepository",map); ReflectionTestUtils.setField(paths,"edgeRepository",graph);
        ReflectionTestUtils.setField(controller,"positioning",positions); ReflectionTestUtils.setField(controller,"pathfinding",paths);
        var upper=radios.stream().map(ap -> new PositioningService.ScanInput(ap.getMacAddress(),ap.getFloor()==4?-50:-80)).toList();
        var first=controller.locate(Map.of("scans",upper),request).getBody();
        assertEquals("ROOM-UP",((PathfindingService.PathResult)first.get("route")).origin);
        var lower=radios.stream().map(ap -> new PositioningService.ScanInput(ap.getMacAddress(),ap.getFloor()==1?-50:-80)).toList();
        var next=controller.locate(Map.of("scans",lower),request).getBody();
        assertEquals(1,((Map<?,?>)next.get("location")).get("floor"));
        assertEquals("STAIR-DOWN",((PathfindingService.PathResult)next.get("route")).origin);
        assertEquals("EXIT-FIELD",((PathfindingService.PathResult)next.get("route")).destination);
    }
}
