package com.evacsense.auth

import android.content.Intent
import android.graphics.BitmapFactory
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.view.View
import android.widget.Button
import android.widget.ImageView
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.lifecycle.Lifecycle
import com.google.gson.JsonParser
import retrofit2.Call
import retrofit2.Callback
import retrofit2.Response

class DashboardActivity : CampusSessionActivity() {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var authService: AuthService
    private var currentDrillId: Int? = null
    private var drillCall: Call<ActiveDrillResponse>? = null
    private val drillPoll = Runnable { pollDrill() }
    private var student = false
    private var hostedPhotos = false
    private var hasPhoto = false
    private var enrollmentPromptShown = false
    private var enrollmentOfferPending = false
    private var enrollmentDialog: AlertDialog? = null
    private var takingOrSavingPhoto = false

    private val token get() = getSharedPreferences("evacsense_prefs", MODE_PRIVATE).getString("auth_token", null)
    private val photoStatus get() = findViewById<TextView>(R.id.photoStatusText)
    private val photoButton get() = findViewById<Button>(R.id.registerPhotoButton)
    private val removePhotoButton get() = findViewById<Button>(R.id.removePhotoButton)
    private val photoFrame get() = findViewById<ImageView>(R.id.studentPhotoFrame)
    private val camera = FaceCamera(this, "enrollment", ::uploadPhoto) { message ->
        photoStatus.text = message
        setPhotoBusy(false)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_dashboard)
        val name = intent.getStringExtra("USER_NAME") ?: "User"
        val role = intent.getStringExtra("USER_ROLE") ?: "Student"
        val email = intent.getStringExtra("USER_EMAIL") ?: ""
        student = role == "Student"
        enrollmentPromptShown = savedInstanceState?.getBoolean("enrollmentPromptShown") ?: false
        findViewById<TextView>(R.id.detailsText).text = "$name · $role\n$email"
        val photoContainer = findViewById<View>(R.id.photoContainer)
        photoContainer.visibility = View.GONE
        authService = ApiClient.getService(this)

        if (student) {
            val peersButton = findViewById<Button>(R.id.peersButton)
            peersButton.setOnClickListener { startActivity(Intent(this, PeerReportActivity::class.java)) }
            photoRequest(authService.getCampusAuth(), {}) { campus ->
                peersButton.visibility = if (campus.campusRegistration) View.VISIBLE else View.GONE
                if (campus.faceVerification) {
                    hostedPhotos = campus.manualAccounts
                    photoContainer.visibility = View.VISIBLE
                    refreshPhotoStatus(offerEnrollment = campus.manualAccounts)
                }
            }
        }

        findViewById<Button>(R.id.connectionButton).setOnClickListener {
            startActivity(Intent(this, ConnectionActivity::class.java))
        }
        findViewById<Button>(R.id.checkInButton).setOnClickListener {
            startActivity(Intent(this, CheckInActivity::class.java))
        }
        findViewById<Button>(R.id.navigationButton).setOnClickListener {
            startActivity(Intent(this, NavigationActivity::class.java))
        }
        findViewById<Button>(R.id.changePasswordButton).setOnClickListener { showChangePassword() }
        findViewById<Button>(R.id.logoutButton).setOnClickListener {
            ApiClient.clearSession(this)
            returnToLogin()
        }

        photoButton.setOnClickListener {
            if (hostedPhotos) offerEnrollment() else openCamera()
        }
        removePhotoButton.setOnClickListener {
            AlertDialog.Builder(this).setTitle("Remove check-in photo?")
                .setMessage("You can register a new photo later or check in with a marshal.")
                .setNegativeButton("Cancel", null)
                .setPositiveButton("Remove") { _, _ -> removePhoto() }.show()
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putBoolean("enrollmentPromptShown", enrollmentPromptShown)
        super.onSaveInstanceState(outState)
    }

    private fun offerEnrollment() {
        if (enrollmentDialog?.isShowing == true) return
        enrollmentOfferPending = false
        enrollmentPromptShown = true
        enrollmentDialog = AlertDialog.Builder(this).setTitle("Enroll your face for check-in")
            .setMessage("Take a selfie to set up self check-in. EvacSense encrypts your enrollment photo and compares it with check-in photos. You can remove it from this dashboard.")
            .setNegativeButton("Later", null)
            .setPositiveButton("Agree and open camera") { _, _ -> openCamera() }.show()
    }

    private fun offerEnrollmentWhenVisible() {
        if (enrollmentOfferPending && lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) offerEnrollment()
    }

    private fun openCamera() {
        setPhotoBusy(true)
        camera.launch()
    }

    private fun setPhotoBusy(busy: Boolean) {
        takingOrSavingPhoto = busy
        photoButton.isEnabled = !busy
        removePhotoButton.isEnabled = !busy
    }

    private fun refreshPhotoStatus(offerEnrollment: Boolean = false) {
        val bearer = token ?: return
        setPhotoBusy(true)
        photoRequest(authService.getPhotoStatus("Bearer $bearer"), ::showPhotoError) { body ->
            showPhotoStatus(body.hasPhoto)
            enrollmentOfferPending = offerEnrollment && !hasPhoto && !enrollmentPromptShown
            offerEnrollmentWhenVisible()
            if (!hostedPhotos && body.photoBase64 != null) {
                runCatching {
                    val bytes = Base64.decode(body.photoBase64.substringAfter(','), Base64.DEFAULT)
                    photoFrame.setImageBitmap(BitmapFactory.decodeByteArray(bytes, 0, bytes.size))
                    photoFrame.visibility = View.VISIBLE
                }
            }
        }
    }

    private fun showPhotoStatus(registered: Boolean) {
        hasPhoto = registered
        photoStatus.text = if (hasPhoto) "Face enrolled for check-in." else "Register your face here before requesting a check-in."
        photoButton.text = if (hasPhoto) "Change photo" else "Register photo"
        removePhotoButton.visibility = if (hostedPhotos && hasPhoto) View.VISIBLE else View.GONE
        if (!hasPhoto) {
            photoFrame.setImageDrawable(null)
            photoFrame.visibility = View.GONE
        }
        setPhotoBusy(false)
    }

    private fun uploadPhoto(photo: String) {
        val bearer = token ?: return setPhotoBusy(false)
        setPhotoBusy(true)
        photoStatus.text = "Uploading photo…"
        photoRequest(authService.registerStudentPhoto("Bearer $bearer", PhotoRegistrationRequest(photo)), ::showPhotoError) {
            showPhotoStatus(true)
        }
    }

    private fun removePhoto() {
        val bearer = token ?: return
        setPhotoBusy(true)
        photoRequest(authService.removeStudentPhoto("Bearer $bearer"), ::showPhotoError) { showPhotoStatus(false) }
    }

    private fun showPhotoError(message: String) {
        photoStatus.text = message
        setPhotoBusy(false)
    }

    private fun <T> photoRequest(call: Call<T>, failure: (String) -> Unit, success: (T) -> Unit) {
        call.enqueue(object : Callback<T> {
            override fun onResponse(call: Call<T>, response: Response<T>) {
                if (isFinishing || isDestroyed) return
                val body = response.body()
                if (response.isSuccessful && body != null) success(body)
                else {
                    val message = runCatching {
                        response.errorBody()?.string()?.let { JsonParser.parseString(it).asJsonObject.get("message")?.asString }
                    }.getOrNull()
                    failure(message ?: "Could not update your photo. Try again or check in with a marshal.")
                }
            }
            override fun onFailure(call: Call<T>, error: Throwable) {
                if (!isFinishing && !isDestroyed) failure("Couldn't connect. Try again or check in with a marshal.")
            }
        })
    }

    override fun onResume() {
        super.onResume()
        if (enrollmentOfferPending) handler.post { offerEnrollmentWhenVisible() }
        if (student && !isFinishing) handler.post(drillPoll)
    }

    override fun onPause() {
        handler.removeCallbacks(drillPoll)
        drillCall?.cancel()
        drillCall = null
        super.onPause()
    }

    private fun pollDrill() {
        val bearer = token ?: return
        val check = authService.getActiveDrill("Bearer $bearer")
        drillCall = check
        check.enqueue(object : Callback<ActiveDrillResponse> {
            override fun onResponse(call: Call<ActiveDrillResponse>, response: Response<ActiveDrillResponse>) {
                if (drillCall !== call) return
                val drill = response.body()?.activeDrill
                if (response.isSuccessful && currentDrillId != drill?.id) {
                    if (drill == null) currentDrillId = null
                    else if (!takingOrSavingPhoto && enrollmentDialog?.isShowing != true) {
                        currentDrillId = drill.id
                        Toast.makeText(this@DashboardActivity, "Active drill: ${drill.name}", Toast.LENGTH_LONG).show()
                        startActivity(Intent(this@DashboardActivity, NavigationActivity::class.java))
                    }
                }
                nextPoll(call)
            }
            override fun onFailure(call: Call<ActiveDrillResponse>, error: Throwable) = nextPoll(call)
        })
    }

    private fun nextPoll(check: Call<ActiveDrillResponse>) {
        if (drillCall === check) {
            drillCall = null
            handler.postDelayed(drillPoll, 3000)
        }
    }
}
