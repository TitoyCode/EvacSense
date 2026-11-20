package com.evacsense.controller;

import com.evacsense.model.Edge;
import com.evacsense.model.Room;
import tools.jackson.databind.ObjectMapper;
import com.evacsense.repository.EdgeRepository;
import com.evacsense.repository.RoomRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class NavigationControllerTest {
    @Mock RoomRepository rooms;
    @Mock EdgeRepository edges;
    @Mock DrillController drills;
    @InjectMocks NavigationController controller;

    private Room room() { return new Room("ROOM-801", "New lab", 8, "New building", 0f, 10f, 0f, 8f); }

    @Test void persistsAMeasuredDoorwayOnTheRoomBoundary() {
        Room existing = room(), update = room(); update.setDoorX(10f); update.setDoorY(4f);
        when(rooms.findById(existing.getId())).thenReturn(Optional.of(existing));
        assertEquals(HttpStatus.OK, controller.updateNode(existing.getId(), update).getStatusCode());
        assertEquals(10f, existing.getDoorX()); assertEquals(4f, existing.getDoorY());
    }

    @Test void rejectsIncompleteOrOffWallDoorways() {
        Room incomplete = room(); incomplete.setDoorX(10f);
        Room interior = room(); interior.setDoorX(5f); interior.setDoorY(4f);
        Room outside = room(); outside.setDoorX(12f); outside.setDoorY(0f);
        for (Room node : List.of(incomplete, interior, outside)) assertEquals(HttpStatus.BAD_REQUEST, controller.createNode(node).getStatusCode());
        verify(rooms, never()).save(any());
    }

    @Test void acceptsTheSpatialJsonContractUsedByTheMapEditor() throws Exception {
        ObjectMapper mapper = new ObjectMapper();
        Room parsed = mapper.readValue("{\"id\":\"ROOM-801\",\"name\":\"New lab\",\"floor\":8,\"building\":\"New wing\",\"xMin\":1,\"xMax\":10,\"yMin\":2,\"yMax\":8}", Room.class);
        assertEquals(1f, parsed.getxMin()); assertEquals(10f, parsed.getxMax());
        assertTrue(mapper.valueToTree(parsed).has("xMin"));
        assertEquals(HttpStatus.CREATED, controller.createNode(parsed).getStatusCode());
    }

    @Test void createsArbitraryBuildingAndFloorWithSavedGeometry() {
        Room room = room();
        assertEquals(HttpStatus.CREATED, controller.createNode(room).getStatusCode());
        verify(rooms).save(room);
        verify(drills).triggerSSEBroadcast(any());
    }

    @Test void rejectsMissingInvertedAndNonfiniteBounds() {
        Room missing = room(); missing.setxMin(null);
        Room inverted = room(); inverted.setyMax(-1f);
        Room infinite = room(); infinite.setxMax(Float.POSITIVE_INFINITY);
        for (Room node : List.of(missing, inverted, infinite)) assertEquals(HttpStatus.BAD_REQUEST, controller.createNode(node).getStatusCode());
        verify(rooms, never()).save(any());
    }

    @Test void updatesExistingSpaceWithoutChangingItsGraphIdentity() {
        Room existing = room();
        Room update = new Room("ROOM-801", "Updated lab", 9, "Expanded wing", 2f, 12f, 3f, 11f);
        when(rooms.findById(existing.getId())).thenReturn(Optional.of(existing));
        assertEquals(HttpStatus.OK, controller.updateNode(existing.getId(), update).getStatusCode());
        assertEquals("ROOM-801", existing.getId()); assertEquals(9, existing.getFloor());
        assertEquals("Expanded wing", existing.getBuilding()); assertEquals(12f, existing.getxMax());
        verify(rooms).save(existing);
    }

    @Test void rejectsIdentityChangesAndInvalidPathwayCosts() {
        assertEquals(HttpStatus.BAD_REQUEST, controller.updateNode("ROOM-OTHER", room()).getStatusCode());
        for (Float cost : List.of(0f, -1f, Float.NaN, Float.POSITIVE_INFINITY)) {
            assertEquals(HttpStatus.BAD_REQUEST, controller.createEdge(new Edge("ROOM-A", "ROOM-B", cost, false)).getStatusCode());
        }
        verify(edges, never()).save(any());
    }

    @Test void rejectsDuplicateUndirectedConnections() {
        when(rooms.existsById(any())).thenReturn(true);
        when(edges.findAll()).thenReturn(List.of(new Edge("ROOM-B", "ROOM-A", 5f, false)));
        assertEquals(HttpStatus.CONFLICT, controller.createEdge(new Edge("ROOM-A", "ROOM-B", 7f, false)).getStatusCode());
        verify(edges, never()).save(any());
    }
}
