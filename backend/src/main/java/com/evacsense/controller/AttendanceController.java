package com.evacsense.controller;

import com.evacsense.model.*;
import com.evacsense.repository.*;
import com.evacsense.security.RequireRole;
import com.evacsense.service.FaceRecognitionService;
import com.evacsense.service.SessionLogger;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDateTime;
import java.util.*;

@RestController
@RequestMapping("/api")
public class AttendanceController {

    @Autowired
    private ClassroomAttendanceRepository classroomAttendanceRepository;
    @Autowired
    private ClassroomOccupancyRepository occupancy;
    @Autowired
    private RoomRepository rooms;

    @Autowired
    private DrillSessionRepository drillSessionRepository;

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private FaceRecognitionService faceRecognitionService;

    @Autowired
    private SessionLogger sessionLogger;

    @Autowired
    private DrillController drillController;

    private ResponseEntity<Map<String, Object>> buildErrorResponse(HttpStatus status, String message, String errorDetail) {
        Map<String, Object> response = new HashMap<>();
        response.put("status", "error");
        response.put("message", message);
        response.put("errors", Arrays.asList(errorDetail));
        return new ResponseEntity<>(response, status);
    }

    private boolean atAssembly(DrillSession drill, String id) {
        return occupancy.findByDrillIdAndUserId(drill.getId(), id)
                .filter(record -> "auto".equals(record.getDetectionMethod()) && "verified".equals(record.getStatus()))
                .filter(record -> record.getTimestamp().isAfter(LocalDateTime.now().minusSeconds(60)))
                .map(ClassroomOccupancy::getRoomId)
                .filter(room -> room.startsWith("EXIT-"))
                .filter(rooms::existsById).isPresent();
    }

    private ResponseEntity<Map<String, Object>> assemblyRequired() {
        return buildErrorResponse(HttpStatus.CONFLICT, "Wait for a fresh Wi-Fi estimate in a mapped assembly area or see a marshal.",
                "A recent automatic assembly location is required.");
    }

    @RequireRole("Student")
    @PostMapping("/checkin/detect")
    public ResponseEntity<Map<String, Object>> detectArrival(@RequestBody Map<String, String> body, HttpServletRequest request) {
        User student = (User) request.getAttribute("currentUser");

        Optional<DrillSession> activeDrill = drillSessionRepository.findFirstByStatus("active");
        if (activeDrill.isEmpty()) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "No active earthquake drill session is currently running.", 
                    "No active drill found.");
        }

        if (!atAssembly(activeDrill.get(), student.getId())) return assemblyRequired();

        Map<String, Object> response = new HashMap<>();
        response.put("status", "success");
        response.put("action", "detect_arrival");
        response.put("student", Map.of(
                "id", student.getId(),
                "name", student.getName(),
                "department", student.getDepartment() != null ? student.getDepartment() : ""
        ));
        response.put("message", "Campus Wi-Fi places you in a mapped assembly area.");
        response.put("errors", Collections.emptyList());

        return ResponseEntity.ok(response);
    }

    @RequireRole("Student")
    @PostMapping("/checkin/verify")
    public ResponseEntity<Map<String, Object>> verifyStudentId(@RequestBody Map<String, String> body, HttpServletRequest request) {
        User companion = (User) request.getAttribute("currentUser");
        var drill = drillSessionRepository.findFirstByStatus("active");
        if (drill.isEmpty() || !atAssembly(drill.get(), companion.getId())) return assemblyRequired();
        String studentId = body.get("studentId");
        if (studentId == null || studentId.isBlank() || studentId.equals(companion.getId()))
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "Enter the campus ID of a companion.", "A distinct student ID is required.");

        Optional<User> studentOpt = userRepository.findById(studentId)
                .filter(user -> "Student".equals(user.getRole()) && "active".equals(user.getStatus()));
        if (studentOpt.isEmpty()) {
            Map<String, Object> error = new HashMap<>();
            error.put("status", "error");
            error.put("message", "Verification failed. Student ID does not exist in registry.");
            return new ResponseEntity<>(error, HttpStatus.NOT_FOUND);
        }

        User student = studentOpt.get();
        Map<String, Object> response = new HashMap<>();
        response.put("status", "success");
        response.put("student", Map.of(
                "id", student.getId(),
                "name", student.getName(),
                "role", student.getRole(),
                "department", student.getDepartment() != null ? student.getDepartment() : ""
        ));
        return ResponseEntity.ok(response);
    }

    @RequireRole("Student")
    @PostMapping("/checkin/face")
    public ResponseEntity<Map<String, Object>> submitFaceCheckIn(@RequestBody Map<String, String> body, HttpServletRequest request) {
        User student = (User) request.getAttribute("currentUser");
        String studentId = student.getId();
        String photo = body.get("photo");
        String ip = request.getRemoteAddr();

        Optional<DrillSession> activeDrill = drillSessionRepository.findFirstByStatus("active");
        if (activeDrill.isEmpty()) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "No active drill session running.", "No active drill found.");
        }

        if (!atAssembly(activeDrill.get(), studentId)) return assemblyRequired();

        ClassroomAttendance attendance = classroomAttendanceRepository
                .findByDrillIdAndUserId(activeDrill.get().getId(), studentId)
                .orElseGet(() -> new ClassroomAttendance(activeDrill.get().getId(), studentId, "Absent"));

        if (attendance.getStatus() != null && attendance.getStatus().startsWith("Present")) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "You have already been verified.", "Duplicate check-in");
        }

        // Call face recognition service
        FaceRecognitionService.FaceVerifyResult result = faceRecognitionService.verifyFace(studentId, photo);

        if (result.success) {
            attendance.setStatus("Present");
            attendance.setArrivalTime(LocalDateTime.now());
            attendance.setMethod("face");
            attendance.setFaceConfidence(result.confidence);
            attendance.setVerifiedBy("auto");
            classroomAttendanceRepository.save(attendance);

            sessionLogger.logEvent("token_validation", student.getEmail(), ip, 
                    "Face biometric check-in succeeded. Confidence: " + result.confidence + "%");

            // Broadcast updates
            drillController.broadcastUpdate();

            Map<String, Object> response = new HashMap<>();
            response.put("status", "success");
            response.put("attendance", Map.of(
                    "id", attendance.getId(),
                    "status", attendance.getStatus(),
                    "arrivalTime", attendance.getArrivalTime().toString()
            ));
            response.put("faceConfidence", result.confidence);
            response.put("message", result.message);

            return ResponseEntity.ok(response);
        } else {
            // Failure
            if (result.attemptsRemaining == 0) {
                // Flag manual marshal override
                attendance.setStatus("Missing");
                attendance.setVerifiedBy("requires-marshal");
                classroomAttendanceRepository.save(attendance);

                sessionLogger.logEvent("failed_attempt", student.getEmail(), ip, 
                        "Face recognition lockout triggered after 3 failures");

                drillController.broadcastUpdate();
            }

            Map<String, Object> response = new HashMap<>();
            response.put("status", "error");
            response.put("attemptsRemaining", result.attemptsRemaining);
            response.put("message", result.message);

            return new ResponseEntity<>(response, HttpStatus.UNAUTHORIZED);
        }
    }

    // 4. Companion Peer-Assisted Check-In
    @RequireRole("Student")
    @PostMapping("/checkin/peer")
    public ResponseEntity<Map<String, Object>> submitPeerCheckIn(@RequestBody Map<String, String> body, HttpServletRequest request) {
        String classmateId = body.get("classmateId");
        String photo = body.get("photo");
        User companion = (User) request.getAttribute("currentUser");
        String ip = request.getRemoteAddr();

        Optional<DrillSession> activeDrill = drillSessionRepository.findFirstByStatus("active");
        if (activeDrill.isEmpty()) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "No active drill session running.", "No active drill found.");
        }

        if (!atAssembly(activeDrill.get(), companion.getId())) return assemblyRequired();
        if (classmateId == null || classmateId.isBlank() || classmateId.equals(companion.getId()))
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "Enter the campus ID of a companion.", "A distinct student ID is required.");
        Optional<User> classmateOpt = userRepository.findById(classmateId)
                .filter(user -> "Student".equals(user.getRole()) && "active".equals(user.getStatus()));
        if (classmateOpt.isEmpty()) {
            return buildErrorResponse(HttpStatus.NOT_FOUND, "Classmate student record does not exist.", "Invalid classmateId: " + classmateId);
        }

        User classmate = classmateOpt.get();

        ClassroomAttendance attendance = classroomAttendanceRepository
                .findByDrillIdAndUserId(activeDrill.get().getId(), classmateId)
                .orElseGet(() -> new ClassroomAttendance(activeDrill.get().getId(), classmateId, "Absent"));

        if (attendance.getStatus() != null && attendance.getStatus().startsWith("Present")) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "This classmate has already been verified.", "Duplicate peer check-in");
        }

        FaceRecognitionService.FaceVerifyResult result = faceRecognitionService.verifyFace(classmateId, photo);

        if (result.success) {
            attendance.setStatus("Present (Peer-Assisted)");
            attendance.setArrivalTime(LocalDateTime.now());
            attendance.setMethod("peer-assisted");
            attendance.setFaceConfidence(result.confidence);
            attendance.setVerifiedBy(companion.getId());
            classroomAttendanceRepository.save(attendance);

            sessionLogger.logEvent("token_validation", companion.getEmail(), ip, 
                    "Checked in peer classmate " + classmate.getName() + " (ID: " + classmateId + ")");

            // Broadcast SSE
            drillController.broadcastUpdate();

            Map<String, Object> response = new HashMap<>();
            response.put("status", "success");
            response.put("attendance", Map.of(
                    "id", attendance.getId(),
                    "status", attendance.getStatus(),
                    "arrivalTime", attendance.getArrivalTime().toString()
            ));
            response.put("faceConfidence", result.confidence);
            response.put("message", "Peer-Assisted check-in verified successfully for " + classmate.getName() + "!");

            return ResponseEntity.ok(response);
        } else {
            if (result.attemptsRemaining == 0) {
                attendance.setStatus("Missing");
                attendance.setVerifiedBy("requires-marshal");
                classroomAttendanceRepository.save(attendance);

                sessionLogger.logEvent("failed_attempt", companion.getEmail(), ip, 
                        "Peer face recognition lockout triggered after 3 failures for classmate " + classmateId);

                drillController.broadcastUpdate();
            }

            Map<String, Object> response = new HashMap<>();
            response.put("status", "error");
            response.put("attemptsRemaining", result.attemptsRemaining);
            response.put("message", "Biometric verification failed for classmate: " + result.message);

            return new ResponseEntity<>(response, HttpStatus.UNAUTHORIZED);
        }
    }

    // 5. Emergency Distress Signal Trigger
    @RequireRole({"Student", "Teacher"})
    @PostMapping("/checkin/distress")
    public ResponseEntity<Map<String, Object>> submitDistressAlert(@RequestBody Map<String, String> body, HttpServletRequest request) {
        User student = (User) request.getAttribute("currentUser");
        String studentId = student.getId();
        String ip = request.getRemoteAddr();

        Optional<DrillSession> activeDrill = drillSessionRepository.findFirstByStatus("active");
        if (activeDrill.isEmpty()) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "No active drill session is currently running.", "No active drill found.");
        }

        String location = occupancy.findByDrillIdAndUserId(activeDrill.get().getId(), studentId)
                .filter(record -> "auto".equals(record.getDetectionMethod()) && "verified".equals(record.getStatus()))
                .filter(record -> record.getTimestamp().isAfter(LocalDateTime.now().minusSeconds(60)))
                .map(ClassroomOccupancy::getRoomId).flatMap(rooms::findById)
                .map(room -> room.getBuilding() + " · " + room.getName()).orElse("Location unconfirmed");

        ClassroomAttendance attendance = classroomAttendanceRepository
                .findByDrillIdAndUserId(activeDrill.get().getId(), studentId)
                .orElseGet(() -> new ClassroomAttendance(activeDrill.get().getId(), studentId, "Absent"));

        attendance.setIsDistress(true);
        attendance.setDistressLocation(location);
        attendance.setDistressTime(LocalDateTime.now());
        classroomAttendanceRepository.save(attendance);

        sessionLogger.logEvent("failed_attempt", student.getEmail(), ip, 
                "EMERGENCY DISTRESS ALERT TRIGGERED. Location: " + location);

        // Broadcast distress SSE
        drillController.broadcastUpdate();

        Map<String, Object> response = new HashMap<>();
        response.put("status", "success");
        response.put("message", "Assistance request recorded in the campus dashboard.");

        return ResponseEntity.ok(response);
    }

    // 6. Manual Marshal Clear Override (Drill coordinator clears from dashboard)
    @RequireRole({"Admin", "Drill Coordinator"})
    @PutMapping("/checkin/clear/{userId}")
    public ResponseEntity<Map<String, Object>> manualMarshalClear(@PathVariable String userId, HttpServletRequest request) {
        User coordinator = (User) request.getAttribute("currentUser");
        String ip = request.getRemoteAddr();

        Optional<DrillSession> activeDrill = drillSessionRepository.findFirstByStatus("active");
        if (activeDrill.isEmpty()) {
            return buildErrorResponse(HttpStatus.BAD_REQUEST, "No active drill session running.", "No active drill found.");
        }

        Optional<User> targetUserOpt = userRepository.findById(userId);
        if (targetUserOpt.isEmpty()) {
            return buildErrorResponse(HttpStatus.NOT_FOUND, "User account not found.", "Invalid userId: " + userId);
        }

        User targetUser = targetUserOpt.get();

        ClassroomAttendance attendance = classroomAttendanceRepository
                .findByDrillIdAndUserId(activeDrill.get().getId(), userId)
                .orElseGet(() -> new ClassroomAttendance(activeDrill.get().getId(), userId, "Absent"));

        attendance.setStatus("Present");
        attendance.setArrivalTime(LocalDateTime.now());
        attendance.setMethod("manual-marshal");
        attendance.setIsDistress(false); // clear distress on checkout
        attendance.setVerifiedBy(coordinator.getName());
        classroomAttendanceRepository.save(attendance);

        // Reset biometric lockout cache
        faceRecognitionService.resetRetryAttempts(userId);

        sessionLogger.logEvent("role_update", targetUser.getEmail(), ip, 
                "Evacuation cleared manually by safety marshal: " + coordinator.getName());

        // Broadcast update
        drillController.broadcastUpdate();

        Map<String, Object> response = new HashMap<>();
        response.put("status", "success");
        response.put("message", "Evacuee " + targetUser.getName() + " has been cleared manually and marked PRESENT.");

        return ResponseEntity.ok(response);
    }
}
