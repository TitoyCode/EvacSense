package com.evacsense.config;

import com.evacsense.repository.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class DatabaseSeederTest {
    @Mock UserRepository users;
    @Mock RoomRepository rooms;
    @Mock EdgeRepository edges;
    @Mock AccessPointRepository accessPoints;
    @Mock ClassroomAttendanceRepository attendance;
    @Mock ClassroomOccupancyRepository occupancy;
    @InjectMocks DatabaseSeeder seeder;

    @Test void startupPreservesExistingBuildingData() throws Exception {
        when(rooms.count()).thenReturn(1L);
        seeder.run();
        verify(rooms, never()).deleteAll();
        verify(edges, never()).deleteAll();
        verify(accessPoints, never()).deleteAll();
        verify(attendance, never()).deleteAll();
        verify(occupancy, never()).deleteAll();
        verify(users, never()).saveAll(any());
        verify(rooms, never()).saveAll(any());
    }

    @Test void startupPreservesAttendanceEvenWithoutSavedRooms() throws Exception {
        when(attendance.count()).thenReturn(1L);
        seeder.run();
        verify(attendance, never()).deleteAll();
        verify(users, never()).saveAll(any());
        verify(rooms, never()).saveAll(any());
    }
}
