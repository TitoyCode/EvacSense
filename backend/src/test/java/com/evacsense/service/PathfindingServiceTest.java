package com.evacsense.service;

import com.evacsense.model.Edge;
import com.evacsense.model.Room;
import com.evacsense.repository.EdgeRepository;
import com.evacsense.repository.RoomRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class PathfindingServiceTest {
    @Mock RoomRepository rooms;
    @Mock EdgeRepository edges;
    @InjectMocks PathfindingService service;
    private Room node(String id) { return new Room(id, id, 8, "New wing", 0f, 5f, 0f, 5f); }
    private int nextEdgeId = 1;
    private Edge edge(String from, String to, float weight) {
        Edge edge = new Edge(from, to, weight, false); edge.setId(nextEdgeId++); return edge;
    }
    private void nodes() { when(rooms.findAll()).thenReturn(List.of(node("ROOM-801"), node("STAIR-8"), node("EXIT-NEW"))); }

    @Test void findsAConfiguredExitWithoutAssumingBuildingFloorOrExitNames() {
        nodes();
        when(edges.findByIsBlocked(false)).thenReturn(List.of(edge("ROOM-801", "STAIR-8", 3f), edge("STAIR-8", "EXIT-NEW", 4f)));
        var result = service.computeShortestPath("ROOM-801");
        assertEquals("EXIT-NEW", result.destination); assertEquals(7, result.totalDistance);
        assertEquals(3, result.path.size());
    }

    @Test void returnsNoRouteWhenAllUsableConnectionsAreUnavailable() {
        nodes(); when(edges.findByIsBlocked(false)).thenReturn(List.of(edge("ROOM-801", "STAIR-8", 3f)));
        assertNull(service.computeShortestPath("ROOM-801"));
    }

    @Test void ignoresInvalidLegacyCostsInsteadOfSelectingAnUnsafeShortcut() {
        nodes();
        when(edges.findByIsBlocked(false)).thenReturn(List.of(edge("ROOM-801", "EXIT-NEW", -10f), edge("ROOM-801", "STAIR-8", 3f), edge("STAIR-8", "EXIT-NEW", 4f)));
        assertEquals(7, service.computeShortestPath("ROOM-801").totalDistance);
    }
}
