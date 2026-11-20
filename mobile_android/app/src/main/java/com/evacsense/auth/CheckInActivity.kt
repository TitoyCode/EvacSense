package com.evacsense.auth

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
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

class CheckInActivity : CampusSessionActivity(), IndoorLocationTracker.Listener {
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
        pendingPeer = savedInstanceState?.getString("pendingPeer")
        request(service.getCampusAuth(), {}) { campus, _ ->
            faceVerification = campus?.faceVerification == true
            findViewById<View>(R.id.companionCard).visibility =
                if (faceVerification && campus?.manualAccounts != true) View.VISIBLE else View.GONE
        }
        findViewById<Button>(R.id.backToDashboardButton).setOnClickListener { finish() }
        findViewById<Button>(R.id.manualArrivalButton).setOnClickListener {
            AlertDialog.Builder(this).setTitle("Check in with a marshal")
                .setMessage("Tell a campus marshal your student ID so they can confirm your arrival in the dashboard.")
                .setPositiveButton("OK", null).show()
        }
        detectButton.setOnClickListener { checkArrival() }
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
        if (::tracker.isInitialized) tracker.start()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putString("pendingPeer", pendingPeer)
        super.onSaveInstanceState(outState)
    }

    override fun onPause() {
        if (::tracker.isInitialized) tracker.stop()
        super.onPause()
    }

    override fun onLocation(result: JsonObject, measuredAtMs: Long) {
        val location = result.getAsJsonObject("location")
        networkStatus.text = "Wi-Fi estimate: ${location.get("name").asString}"
    }

    override fun onLocationState(state: String, message: String) {
        networkStatus.text = message
    }

    private fun checkArrival() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            locationPermission.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
            return
        }
        tracker.retry()
        detectButton.isEnabled = false
        arrivalStatus.text = "Checking your latest campus Wi-Fi estimate…"
        request(service.detectArrival(token, DetectArrivalRequest(studentId)), { detectButton.isEnabled = true }) { result, error ->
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
        pendingPeer = peer
        faceButton.isEnabled = false
        peerButton.isEnabled = false
        camera.launch()
    }

    private fun captureFailed(message: String) {
        if (pendingPeer == null) faceStatus.text = message else peerStatus.text = message
        pendingPeer = null
        resetCaptureButtons()
    }

    private fun resetCaptureButtons() {
        faceButton.isEnabled = !selfieVerified
        peerButton.isEnabled = verifiedPeer != null
    }

    private fun submitPhoto(photo: String) {
        val peer = pendingPeer
        val status = if (peer == null) faceStatus else peerStatus
        status.text = "Waiting for server confirmation…"
        val call = if (peer == null) service.submitFaceCheckIn(token, FaceCheckInRequest(studentId, photo))
            else service.submitPeerCheckIn(token, PeerCheckInRequest(peer, photo))
        request(call, {}) { result, error ->
            pendingPeer = null
            if (result?.status == "success") {
                status.text = result.message
                if (peer == null) selfieVerified = true else { peerInput.text.clear(); verifiedPeer = null }
            } else status.text = error ?: "Check-in could not be confirmed. See a marshal."
            resetCaptureButtons()
        }
    }

    private fun sendDistress() {
        AlertDialog.Builder(this).setTitle("Request assistance?")
            .setMessage("Send an assistance request to the campus safety dashboard.")
            .setNegativeButton("Cancel", null).setPositiveButton("Send request") { _, _ ->
                distressButton.isEnabled = false
                request(service.submitDistressAlert(token, DistressRequest(studentId, "", "")), { distressButton.isEnabled = true }) { result, error ->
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
