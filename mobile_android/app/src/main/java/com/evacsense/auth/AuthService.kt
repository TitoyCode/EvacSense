package com.evacsense.auth

import retrofit2.Call
import retrofit2.http.Body
import retrofit2.http.POST
import retrofit2.http.GET
import retrofit2.http.Header

/**
 * Interface defining endpoints for EvacSense Authentication and Presence systems.
 */
interface AuthService {
    @POST("api/auth/login")
    fun login(@Body request: LoginRequest): Call<AuthResponse>

    @POST("api/auth/mobile-login")
    fun mobileLogin(@Body request: LoginRequest): Call<AuthResponse>

    @POST("api/auth/register-campus")
    fun registerCampus(@Body request: CampusRegistration): Call<AuthResponse>

    @GET("api/student/peers")
    fun peers(@Header("Authorization") bearerToken: String): Call<PeerRoster>

    @POST("api/student/peers")
    fun reportPeer(@Header("Authorization") bearerToken: String, @Body request: PeerPhotoReport): Call<AuthResponse>

    @retrofit2.http.PUT("api/auth/password")
    fun changePassword(@Header("Authorization") bearerToken: String, @Body request: CampusPasswordChange): Call<AuthResponse>

    @GET("api/teacher/checkpoint")
    fun checkpoint(@Header("Authorization") bearerToken: String, @retrofit2.http.Query("point") point: String,
        @retrofit2.http.Query("student") student: String): Call<TeacherCheckpoint>

    @POST("api/teacher/checkpoint/{action}")
    fun checkpointAction(@Header("Authorization") bearerToken: String, @retrofit2.http.Path("action") action: String,
        @Body request: CheckpointAction): Call<AuthResponse>

    @retrofit2.http.PUT("api/teacher/class-list")
    fun uploadClassList(@Header("Authorization") bearerToken: String, @Body request: ClassListUpload): Call<ClassListUpload>

    @POST("api/auth/google")
    fun googleLogin(@Body request: GoogleLoginRequest): Call<AuthResponse>

    @GET("api/auth/google-challenge")
    fun googleChallenge(): Call<GoogleChallenge>

    @GET("api/campus")
    fun getCampusAuth(): Call<CampusAuth>

    @POST("api/auth/recovery")
    fun recoverAccount(@Body request: RecoveryRequest): Call<AuthResponse>

    @GET("api/auth/validate-token")
    fun validateToken(@Header("Authorization") bearerToken: String): Call<AuthResponse>

    @GET("api/drill/active")
    fun getActiveDrill(@Header("Authorization") bearerToken: String): Call<ActiveDrillResponse>

    @POST("api/auth/register/student")
    fun registerStudent(@Body request: StudentRegisterRequest): Call<AuthResponse>

    @POST("api/auth/register/staff")
    fun registerStaff(@Body request: StaffRegisterRequest): Call<AuthResponse>

    @POST("api/auth/register-photo")
    fun registerStudentPhoto(
        @Header("Authorization") bearerToken: String,
        @Body request: PhotoRegistrationRequest
    ): Call<AuthResponse>

    @GET("api/auth/photo-status")
    fun getPhotoStatus(
        @Header("Authorization") bearerToken: String
    ): Call<PhotoStatusResponse>

    @retrofit2.http.DELETE("api/auth/register-photo")
    fun removeStudentPhoto(@Header("Authorization") bearerToken: String): Call<PhotoStatusResponse>

    // Module 2: Classroom Presence Recording endpoints
    @POST("api/presence/scan")
    fun scanPresence(
        @Header("Authorization") bearerToken: String,
        @Body request: ScanPresenceRequest
    ): Call<PresenceResponse>

    @POST("api/presence/manual")
    fun submitManualOverride(
        @Header("Authorization") bearerToken: String,
        @Body request: ManualOverrideRequest
    ): Call<PresenceResponse>

    // Module 3: Evacuation Routing endpoint
    @POST("api/nav/locate")
    fun locateIndoors(@Header("Authorization") token: String, @Body request: ScanPresenceRequest): Call<com.google.gson.JsonObject>

    @GET("api/nav/route")
    fun getMapRoute(@Header("Authorization") token: String, @retrofit2.http.Query("origin") origin: String): Call<com.google.gson.JsonObject>

    @GET("api/nav/nodes")
    fun getMapNodes(@Header("Authorization") token: String): Call<com.google.gson.JsonObject>

    @GET("api/nav/edges")
    fun getMapEdges(@Header("Authorization") token: String): Call<com.google.gson.JsonObject>

    @GET("api/nav/floor-plan?reference=true")
    fun getFloorPlan(
        @Header("Authorization") token: String,
        @retrofit2.http.Query("building") building: String,
        @retrofit2.http.Query("floor") floor: Int
    ): Call<com.google.gson.JsonObject>

    @GET("api/nav/route")
    fun getEvacuationRoute(
        @Header("Authorization") bearerToken: String,
        @retrofit2.http.Query("origin") originRoomId: String
    ): Call<RouteResponse>

    // Module 4: Evacuation Area Attendance and Biometrics
    @POST("api/auth/microsoft-sso")
    fun microsoftSSO(@Body request: MicrosoftSSORequest): Call<AuthResponse>

    @POST("api/checkin/detect")
    fun detectArrival(
        @Header("Authorization") bearerToken: String,
        @Body request: DetectArrivalRequest
    ): Call<DetectArrivalResponse>

    @POST("api/checkin/verify")
    fun verifyCompanion(
        @Header("Authorization") bearerToken: String,
        @Body request: DetectArrivalRequest
    ): Call<DetectArrivalResponse>

    @POST("api/checkin/face")
    fun submitFaceCheckIn(
        @Header("Authorization") bearerToken: String,
        @Body request: FaceCheckInRequest
    ): Call<CheckInResponse>

    @POST("api/checkin/peer")
    fun submitPeerCheckIn(
        @Header("Authorization") bearerToken: String,
        @Body request: PeerCheckInRequest
    ): Call<CheckInResponse>

    @POST("api/checkin/distress")
    fun submitDistressAlert(
        @Header("Authorization") bearerToken: String,
        @Body request: DistressRequest
    ): Call<DistressResponse>

    // Module 5: Teacher Dashboard endpoints
    @GET("api/teacher/roster")
    fun getTeacherRoster(
        @Header("Authorization") bearerToken: String,
        @retrofit2.http.Query("teacherId") teacherId: String
    ): Call<Map<String, Any>>

    @POST("api/teacher/request-clearance")
    fun requestClearance(
        @Header("Authorization") bearerToken: String,
        @Body request: Map<String, String>
    ): Call<Map<String, Any>>
}

// Request Data Clump DTOs
data class LoginRequest(
    val email: String,
    val password: String
)

data class CampusPasswordChange(val currentPassword: String, val newPassword: String)
data class CampusRegistration(val id: String, val name: String, val email: String, val role: String, val password: String)
data class CheckpointAction(val studentId: String, val pointId: String, val drillId: Long)
data class ClassListUpload(val studentIds: List<String>)
data class TeacherCheckpoint(val activeDrill: ActiveDrillDetails?, val points: List<CheckpointPoint>, val students: List<CheckpointStudent>)
data class CheckpointPoint(val id: String, val name: String)
data class CheckpointStudent(val id: String, val name: String, val inClass: Boolean, val checkpointName: String?,
    val verifiedAt: String?, val verifiedBy: String?, val safeAt: String?, val reportedPoint: String?)
data class PeerRoster(val activeDrill: ActiveDrillDetails?, val points: List<CheckpointPoint>, val students: List<PeerStudent>,
    val photoVerificationAvailable: Boolean = false)
data class PeerPhotoReport(val studentId: String, val pointId: String, val drillId: Long, val photo: String, val consent: Boolean)
data class PeerStudent(val id: String, val name: String, val sections: List<String>, val status: String, val reportedPoint: String?)

data class GoogleLoginRequest(val credential: String)
data class GoogleChallenge(val clientId: String, val nonce: String)
data class CampusAuth(val name: String, val google: Boolean, val demoAuth: Boolean, val faceVerification: Boolean,
    val registration: Boolean, val manualAccounts: Boolean, val campusRegistration: Boolean = false,
    val staffCheckpointCheckIn: Boolean = false, val faceVerificationRequired: Boolean = false)

data class MicrosoftSSORequest(
    val email: String,
    val name: String,
    val microsoftToken: String
)

data class RecoveryRequest(
    val email: String
)

data class StudentRegisterRequest(
    val name: String,
    val email: String,
    val studentId: String,
    val password: String,
    val deviceId: String
)

data class StaffRegisterRequest(
    val name: String,
    val email: String,
    val employeeId: String,
    val password: String,
    val deviceId: String,
    val role: String
)

data class PhotoRegistrationRequest(
    val photoBase64: String,
    val consent: Boolean = true
)

data class PhotoStatusResponse(
    val status: String,
    val hasPhoto: Boolean,
    val photoBase64: String?
)

data class ActiveDrillResponse(
    val status: String,
    val activeDrill: ActiveDrillDetails?
)

data class ActiveDrillDetails(
    val id: Int,
    val name: String,
    val activatedAt: String
)

// Module 2 Request & Response DTOs
data class ScanPresenceRequest(
    val scans: List<WifiScan>,
    val connectedWifi: WifiScan? = null
)

data class WifiScan(
    val macAddress: String,
    val rssi: Int
)

data class ManualOverrideRequest(
    val roomId: String
)

data class PresenceResponse(
    val status: String,
    val action: String?,
    val location: LocationDetails?,
    val message: String?,
    val errors: List<String>?
)

data class LocationDetails(
    val roomId: String?,
    val name: String?,
    val floor: Int?,
    val building: String?,
    val status: String
)

// Module 3 Pathfinding DTOs
data class RouteResponse(
    val status: String,
    val route: EvacuationRouteDetails?
)

data class EvacuationRouteDetails(
    val origin: String,
    val destination: String,
    val totalDistance: Double,
    val path: List<NodeDetails>,
    val instructions: List<InstructionStep>
)

data class NodeDetails(
    val id: String,
    val name: String,
    val floor: Int,
    val building: String
)

data class InstructionStep(
    val step: Int,
    val fromNode: String,
    val toNode: String,
    val text: String
)

// Module 4 Attendance & Distress DTOs
data class DetectArrivalRequest(
    val studentId: String,
    val checkpointId: String? = null
)

data class DetectArrivalResponse(
    val status: String,
    val action: String,
    val student: UserDetails?,
    val message: String,
    val errors: List<String>,
    val checkInRequested: Boolean = false
)

data class UserDetails(
    val id: String,
    val name: String,
    val department: String
)

data class FaceCheckInRequest(
    val studentId: String,
    val photo: String,
    val checkpointId: String? = null
)

data class PeerCheckInRequest(
    val classmateId: String,
    val photo: String
)

data class CheckInResponse(
    val status: String,
    val attendance: AttendanceDetails?,
    val faceConfidence: Double?,
    val attemptsRemaining: Int?,
    val message: String?
)

data class AttendanceDetails(
    val id: Int,
    val status: String,
    val arrivalTime: String
)

data class DistressRequest(
    val studentId: String,
    val location: String,
    val timestamp: String,
    val scans: List<WifiScan>? = null,
    val connectedWifi: WifiScan? = null
)

data class DistressResponse(
    val status: String,
    val message: String
)
