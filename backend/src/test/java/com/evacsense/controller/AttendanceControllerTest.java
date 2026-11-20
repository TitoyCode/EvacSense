package com.evacsense.controller;

import com.evacsense.model.ClassroomOccupancy;
import com.evacsense.model.DrillSession;
import com.evacsense.model.User;
import com.evacsense.repository.ClassroomOccupancyRepository;
import com.evacsense.repository.DrillSessionRepository;
import com.evacsense.repository.RoomRepository;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.LocalDateTime;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class AttendanceControllerTest {
    @Test
    void arrivalNeedsFreshAssemblyEvidenceForTheSignedInStudent() {
        var controller = new AttendanceController();
        var drills = mock(DrillSessionRepository.class);
        var occupancy = mock(ClassroomOccupancyRepository.class);
        var rooms = mock(RoomRepository.class);
        ReflectionTestUtils.setField(controller, "drillSessionRepository", drills);
        ReflectionTestUtils.setField(controller, "occupancy", occupancy);
        ReflectionTestUtils.setField(controller, "rooms", rooms);

        var student = new User("student-a", "Test Student", "student@campus.test", null, "Student", "", "active");
        var request = new MockHttpServletRequest();
        request.setAttribute("currentUser", student);
        var drill = new DrillSession();
        drill.setId(1);
        when(drills.findFirstByStatus("active")).thenReturn(Optional.of(drill));
        var fix = new ClassroomOccupancy(drill.getId(), student.getId(), "EXIT-LAWN", "auto", "verified");
        when(occupancy.findByDrillIdAndUserId(drill.getId(), student.getId())).thenReturn(Optional.of(fix));
        when(rooms.existsById("EXIT-LAWN")).thenReturn(true);

        var form = Map.of("studentId", "another-student");
        fix.setTimestamp(LocalDateTime.now().minusMinutes(2));
        assertEquals(HttpStatus.CONFLICT, controller.detectArrival(form, request).getStatusCode());
        fix.setTimestamp(LocalDateTime.now());
        fix.setDetectionMethod("manual");
        assertEquals(HttpStatus.CONFLICT, controller.detectArrival(form, request).getStatusCode());
        fix.setDetectionMethod("auto");
        var arrival = controller.detectArrival(form, request);
        assertEquals(HttpStatus.OK, arrival.getStatusCode());
        assertEquals(student.getId(), ((Map<?, ?>) arrival.getBody().get("student")).get("id"));
    }
}
