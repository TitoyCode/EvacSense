package com.evacsense.auth

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.core.content.ContextCompat
import androidx.core.widget.doAfterTextChanged
import com.google.gson.JsonObject
import com.google.gson.JsonParser
import retrofit2.Call
import retrofit2.Callback
import retrofit2.Response
import java.time.Instant

class CheckInActivity : CampusSessionActivity(), IndoorLocationTracker.Listener {
    private var staffCheckpoint = false
    private var checkpointReady = false
    private var sendingCheckIn = false
    private lateinit var service: AuthService
    private lateinit var tracker: IndoorLocationTracker
    private lateinit var studentId: String
    private lateinit var networkStatus: TextView
    private lateinit var arrivalStatus: TextView
    private lateinit var faceStatus: TextView
    private lateinit var peerStatus: TextView
    private lateinit var peerInput: EditText
    private lateinit var identityCard: View
    private lateinit var detectButton: Button
    private lateinit var faceButton: Button
    private lateinit var peerButton: Button
    private lateinit var verifyPeerButton: Button
    private lateinit var distressButton: Button
    private var verifiedPeer: String? = null
    private var pendingPeer: String? = null
    private var selfieVerified = false
    private var faceVerification = false
    private var student = false
    private var hostedAccount = false
    private var campusLoaded = false
    private val useSelfCheckIn get() = student && (hostedAccount || staffCheckpoint)
    private var enrolledPhoto: Boolean? = null
    private var captureInProgress = false
    private var awaitingCamera = false
    private var requestedPermission = false
    private var currentPlace: String? = null
    private var currentCheckpoint: String? = null
    private var pendingFaceCheckpoint: String? = null

    private val token: String get() = "Bearer ${preferences().getString("auth_token", "")}"
    private fun preferences() = getSharedPreferences("evacsense_prefs", Context.MODE_PRIVATE)

    private val locationPermission = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        if (::tracker.isInitialized) tracker.retry()
    }
    private val camera = FaceCamera(this, "assembly", ::submitPhoto, ::captureFailed)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val id = preferences().getString("user_id", null)
        if (id.isNullOrBlank() || preferences().getString("auth_token", null).isNullOrBlank()) {
            startActivity(Intent(this, LoginActivity::class.java))
            finish()
            return
        }
        studentId = id
        setContentView(R.layout.activity_checkin)
        service = ApiClient.getService(this)
        tracker = IndoorLocationTracker(this, service, { token }, this)
        networkStatus = findViewById(R.id.networkStateText)
        arrivalStatus = findViewById(R.id.arrivalStatusText)
        faceStatus = findViewById(R.id.faceStatusText)
        peerStatus = findViewById(R.id.peerNameText)
        peerInput = findViewById(R.id.peerStudentIdInput)
        identityCard = findViewById(R.id.biometricsCard)
        detectButton = findViewById(R.id.detectArrivalButton)
        faceButton = findViewById(R.id.captureFaceButton)
        peerButton = findViewById(R.id.capturePeerFaceButton)
        verifyPeerButton = findViewById(R.id.verifyPeerButton)
        distressButton = findViewById(R.id.distressButton)
        student = preferences().getString("user_role", null) == "Student"
        selfieVerified = savedInstanceState?.getBoolean("selfieVerified") ?: false
        pendingPeer = savedInstanceState?.getString("pendingPeer")
        pendingFaceCheckpoint = savedInstanceState?.getString("pendingFaceCheckpoint")
        awaitingCamera = savedInstanceState?.getBoolean("awaitingCamera") ?: false
        captureInProgress = awaitingCamera
        requestedPermission = savedInstanceState?.getBoolean("requestedLocationPermission") ?: false
        if (selfieVerified) arrivalStatus.setText(R.string.campus_checkpoint_confirmed)
        updateRequestButton()
        request(service.getCampusAuth(), {}) { campus, _ ->
            campusLoaded = campus != null
            hostedAccount = campus?.manualAccounts == true
            faceVerification = campus?.faceVerification == true && student
            if (campus?.staffCheckpointCheckIn == true) {
                staffCheckpoint = true
                identityCard.visibility = View.GONE
                if (currentCheckpoint == null && !selfieVerified) arrivalStatus.setText(R.string.campus_checkpoint_staff_checkin)
            }
            updateRequestButton()
            findViewById<Button>(R.id.checkinPeerButton).visibility =
                if (student && campus?.campusRegistration == true) View.VISIBLE else View.GONE
            findViewById<View>(R.id.companionCard).visibility =
                if (faceVerification && campus?.manualAccounts != true) View.VISIBLE else View.GONE
            if (faceVerification && useSelfCheckIn) {
                request(service.getPhotoStatus(token), {}) { status, _ ->
                    enrolledPhoto = status?.hasPhoto
                }
            }
        }
        findViewById<Button>(R.id.backToDashboardButton).setOnClickListener { finish() }
        findViewById<Button>(R.id.checkinPeerButton).setOnClickListener {
            startActivity(Intent(this, PeerReportActivity::class.java))
        }
        findViewById<Button>(R.id.checkinLocationPermissionButton).setOnClickListener { enableLocation() }
        findViewById<Button>(R.id.manualArrivalButton).setOnClickListener {
            AlertDialog.Builder(this).setTitle("Check in with a marshal")
                .setMessage("Tell a campus marshal your student ID so they can confirm your arrival in the dashboard.")
                .setPositiveButton("OK", null).show()
        }
        detectButton.setOnClickListener {
            when {
                !campusLoaded -> requestFaceMessage(getString(R.string.checkin_campus_loading))
                useSelfCheckIn -> startFaceCheckIn()
                else -> checkArrival()
            }
        }
        faceButton.setOnClickListener { beginCapture(null) }
        peerButton.setOnClickListener { verifiedPeer?.let { beginCapture(it) } }
        verifyPeerButton.setOnClickListener { verifyCompanion() }
        distressButton.setOnClickListener { sendDistress() }
        peerInput.doAfterTextChanged {
            verifiedPeer = null
            peerButton.isEnabled = false
        }
    }

    override fun onResume() {
        super.onResume()
        if (::tracker.isInitialized) {
            tracker.start()
            if (!requestedPermission && !hasLocationPermission()) enableLocation()
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putString("pendingPeer", pendingPeer)
        outState.putString("pendingFaceCheckpoint", pendingFaceCheckpoint)
        outState.putBoolean("awaitingCamera", awaitingCamera)
        outState.putBoolean("selfieVerified", selfieVerified)
        outState.putBoolean("requestedLocationPermission", requestedPermission)
        super.onSaveInstanceState(outState)
    }

    override fun onPause() {
        if (::tracker.isInitialized) tracker.stop()
        super.onPause()
    }

    override fun onLocation(result: JsonObject, measuredAtMs: Long) {
        findViewById<Button>(R.id.checkinLocationPermissionButton).visibility = View.GONE
        val checkpoint = result.get("checkpointArrival")?.takeIf { it.isJsonObject }?.asJsonObject
        if (checkpoint != null) {
            staffCheckpoint = true
            currentCheckpoint = checkpoint.get("id").asString
            val name = checkpoint.get("name").asString
            currentPlace = name
            val confirmed = checkpoint.get("confirmed").asBoolean
            val requested = checkpoint.get("requested").asBoolean
            if (confirmed) {
                selfieVerified = true
                findViewById<TextView>(R.id.requestFaceStatus).visibility = View.GONE
            }
            checkpointReady = !confirmed && (useSelfCheckIn || !requested)
            updateRequestButton()
            networkStatus.text = getString(R.string.campus_checkpoint_detected, name)
            arrivalStatus.text = when {
                confirmed -> getString(R.string.campus_checkpoint_confirmed)
                useSelfCheckIn -> getString(R.string.checkin_self_ready)
                requested -> getString(R.string.campus_checkpoint_waiting)
                else -> getString(R.string.campus_checkpoint_ready)
            }
            return
        }
        if (staffCheckpoint) {
            currentCheckpoint = null
            checkpointReady = false
            updateRequestButton()
            if (!selfieVerified) arrivalStatus.setText(R.string.campus_checkpoint_staff_checkin)
        }
        val location = result.getAsJsonObject("location")
        currentPlace = location.get("name").asString
        networkStatus.text = "Wi-Fi estimate: $currentPlace"
        if (useSelfCheckIn && !staffCheckpoint) {
            currentCheckpoint = location.get("roomId")?.takeIf { it.isJsonPrimitive }?.asString?.takeIf { it.startsWith("EXIT-") }
            checkpointReady = currentCheckpoint != null
            if (!selfieVerified) arrivalStatus.setText(if (checkpointReady) R.string.checkin_self_ready else R.string.campus_checkpoint_staff_checkin)
        }
    }

    override fun onLocationState(state: String, message: String) {
        currentPlace = null
        currentCheckpoint = null
        findViewById<Button>(R.id.checkinLocationPermissionButton).visibility =
            if (state == "permission_required") View.VISIBLE else View.GONE
        if (staffCheckpoint) {
            checkpointReady = false
            updateRequestButton()
        }
        networkStatus.text = message
    }

    private fun hasLocationPermission() =
        ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED

    private fun updateRequestButton() {
        detectButton.setText(when {
            useSelfCheckIn || student && !campusLoaded -> R.string.checkin_self
            staffCheckpoint -> R.string.campus_checkpoint_request
            else -> R.string.checkin_text_check_assembly_arrival
        })
        detectButton.isEnabled = !sendingCheckIn && !captureInProgress && !selfieVerified &&
            (student || !staffCheckpoint || checkpointReady)
    }

    private fun requestFaceMessage(message: String) {
        findViewById<TextView>(R.id.requestFaceStatus).apply { text = message; visibility = View.VISIBLE }
    }

    private fun startFaceCheckIn() {
        val point = currentCheckpoint
        if (sendingCheckIn || captureInProgress || selfieVerified) return
        when {
            !faceVerification -> requestFaceMessage(getString(R.string.checkin_face_unavailable))
            enrolledPhoto == false -> requestFaceMessage(getString(R.string.checkin_face_enroll))
            !hasLocationPermission() -> enableLocation()
            !checkpointReady || point == null -> requestFaceMessage(getString(R.string.checkin_self_wifi))
            else -> {
                pendingFaceCheckpoint = point
                requestFaceMessage(getString(R.string.checkin_face_camera))
                beginCapture(null)
            }
        }
    }

    private fun enableLocation() {
        if (requestedPermission && !shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_FINE_LOCATION)) {
            startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
            return
        }
        requestedPermission = true
        locationPermission.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
    }

    private fun checkArrival() {
        if (sendingCheckIn || captureInProgress || (staffCheckpoint && !checkpointReady)) return
        if (!hasLocationPermission()) {
            enableLocation()
            return
        }
        if (!staffCheckpoint) tracker.retry()
        sendingCheckIn = true
        detectButton.isEnabled = false
        arrivalStatus.text = if (staffCheckpoint) getString(R.string.campus_checkpoint_submitting) else "Checking your latest campus Wi-Fi estimate…"
        request(service.detectArrival(token, DetectArrivalRequest(studentId)), {
            sendingCheckIn = false
            updateRequestButton()
        }) { result, error ->
            if (result?.checkInRequested == true) {
                checkpointReady = false
                detectButton.isEnabled = false
                arrivalStatus.text = result.message
                tracker.retry()
                return@request
            }
            if (result?.status == "success") {
                arrivalStatus.text = if (faceVerification) result.message
                    else "Campus Wi-Fi places you at assembly. Ask a marshal to confirm your check-in."
                findViewById<TextView>(R.id.studentVerifiedText).text = result.student?.name ?: studentId
                identityCard.visibility = if (faceVerification) View.VISIBLE else View.GONE
            } else {
                arrivalStatus.text = error ?: "Assembly arrival could not be confirmed. Check with a marshal."
            }
        }
    }

    private fun verifyCompanion() {
        val peer = peerInput.text.toString().trim()
        if (peer.isBlank()) { peerInput.error = "Enter your companion’s campus ID."; return }
        verifiedPeer = null
        peerButton.isEnabled = false
        verifyPeerButton.isEnabled = false
        peerInput.isEnabled = false
        request(service.verifyCompanion(token, DetectArrivalRequest(peer)), {
            verifyPeerButton.isEnabled = true
            peerInput.isEnabled = true
        }) { result, error ->
            if (result?.status == "success" && result.student != null) {
                verifiedPeer = result.student.id
                peerStatus.text = "Verified companion: ${result.student.name}"
                peerButton.isEnabled = true
            } else peerStatus.text = error ?: "Could not verify this campus ID."
        }
    }

    private fun beginCapture(peer: String?) {
        awaitingCamera = true
        captureInProgress = true
        pendingPeer = peer
        faceButton.isEnabled = false
        peerButton.isEnabled = false
        updateRequestButton()
        camera.launch()
    }

    private fun captureFailed(message: String) {
        when {
            pendingFaceCheckpoint != null -> requestFaceMessage(message)
            pendingPeer != null -> peerStatus.text = message
            else -> faceStatus.text = message
        }
        resetCaptureButtons()
    }

    private fun resetCaptureButtons() {
        pendingFaceCheckpoint = null
        pendingPeer = null
        awaitingCamera = false
        captureInProgress = false
        updateRequestButton()
        faceButton.isEnabled = !selfieVerified
        peerButton.isEnabled = verifiedPeer != null
    }

    private fun submitPhoto(photo: String) {
        awaitingCamera = false
        val peer = pendingPeer
        val checkpoint = pendingFaceCheckpoint
        val status = when {
            checkpoint != null -> findViewById<TextView>(R.id.requestFaceStatus).apply { visibility = View.VISIBLE }
            peer != null -> peerStatus
            else -> faceStatus
        }
        status.text = "Waiting for server confirmation…"
        val call = if (peer == null) service.submitFaceCheckIn(token, FaceCheckInRequest(studentId, photo, checkpoint))
            else service.submitPeerCheckIn(token, PeerCheckInRequest(peer, photo))
        request(call, {}) { result, error ->
            if (result?.status == "success") {
                status.text = result.message
                if (peer == null) selfieVerified = true else { peerInput.text.clear(); verifiedPeer = null }
                if (checkpoint != null) {
                    arrivalStatus.text = result.message
                    checkpointReady = false
                    tracker.retry()
                }
            } else status.text = error ?: "Check-in could not be confirmed. See a marshal."
            resetCaptureButtons()
        }
    }

    private fun sendDistress() {
        AlertDialog.Builder(this).setTitle("Request assistance?")
            .setMessage("Send your available Wi-Fi location to the drill coordinator. Current estimate: ${currentPlace ?: "Location unavailable"}.")
            .setNegativeButton("Cancel", null).setPositiveButton("Send request") { _, _ ->
                distressButton.isEnabled = false
                val requestBody = DistressRequest(studentId, currentPlace.orEmpty(), Instant.now().toString(),
                    tracker.assistanceScans(), tracker.connectedWifi())
                request(service.submitDistressAlert(token, requestBody), { distressButton.isEnabled = true }) { result, error ->
                    AlertDialog.Builder(this).setMessage(if (result?.status == "success") result.message
                        else error ?: "Request delivery could not be confirmed. Contact a marshal directly.")
                        .setPositiveButton("OK", null).show()
                }
            }.show()
    }

    private fun <T> request(call: Call<T>, complete: () -> Unit, result: (T?, String?) -> Unit) {
        call.enqueue(object : Callback<T> {
            override fun onResponse(call: Call<T>, response: Response<T>) {
                if (isFinishing || isDestroyed) return
                complete()
                val error = runCatching {
                    response.errorBody()?.string()?.let { JsonParser.parseString(it).asJsonObject.get("message")?.asString }
                }.getOrNull()
                result(response.body(), error)
            }

            override fun onFailure(call: Call<T>, error: Throwable) {
                if (isFinishing || isDestroyed) return
                complete()
                result(null, "Connection lost. Delivery could not be confirmed. Contact a marshal directly.")
            }
        })
    }
}
