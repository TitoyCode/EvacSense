package com.evacsense.auth

import android.content.Intent
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import retrofit2.Call
import retrofit2.Callback
import retrofit2.Response

class PeerReportActivity : CampusSessionActivity() {
    private data class Report(val studentId: String, val pointId: String, val drillId: Long)

    private val handler = Handler(Looper.getMainLooper())
    private val refresh = Runnable { readPeers() }
    private val token get() = getSharedPreferences("evacsense_prefs", MODE_PRIVATE).getString("auth_token", null)
    private val status get() = findViewById<TextView>(R.id.peersStatus)
    private val picker get() = findViewById<Spinner>(R.id.peersPicker)
    private val campusId get() = findViewById<EditText>(R.id.peersCampusId)
    private var read: Call<PeerRoster>? = null
    private var roster: PeerRoster? = null
    private var sending = false
    private var pending: Report? = null
    private val camera = FaceCamera(this, "peer-check-in", ::send) { message ->
        pending = null
        Toast.makeText(this, message, Toast.LENGTH_LONG).show()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_peer_report)
        savedInstanceState?.getString("reportStudent")?.let { student ->
            val point = savedInstanceState.getString("reportPoint") ?: return@let
            pending = Report(student, point, savedInstanceState.getLong("reportDrill"))
        }
        findViewById<Button>(R.id.peersBack).setOnClickListener { finish() }
        findViewById<Button>(R.id.peersSelfCheckin).setOnClickListener {
            startActivity(Intent(this, CheckInActivity::class.java))
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        pending?.let { report ->
            outState.putString("reportStudent", report.studentId)
            outState.putString("reportPoint", report.pointId)
            outState.putLong("reportDrill", report.drillId)
        }
        super.onSaveInstanceState(outState)
    }

    override fun onResume() {
        super.onResume()
        readPeers()
    }

    override fun onPause() {
        read?.cancel()
        read = null
        handler.removeCallbacks(refresh)
        super.onPause()
    }

    private fun readPeers() {
        val bearer = token ?: return
        if (read != null) return
        val call = ApiClient.getService(this).peers("Bearer $bearer")
        read = call
        call.enqueue(object : Callback<PeerRoster> {
            override fun onResponse(call: Call<PeerRoster>, response: Response<PeerRoster>) {
                if (read !== call) return
                val body = response.body()
                if (response.isSuccessful && body != null) {
                    if (roster != body) showRoster(body)
                    status.text = when {
                        !body.photoVerificationAvailable -> getString(R.string.checkin_face_unavailable)
                        body.students.isEmpty() -> getString(R.string.peers_empty)
                        else -> ""
                    }
                } else {
                    clearRoster(response.campusError(getString(R.string.peers_unavailable)))
                }
                schedule(call)
            }

            override fun onFailure(call: Call<PeerRoster>, error: Throwable) {
                if (read !== call) return
                clearRoster(getString(R.string.peers_unavailable))
                schedule(call)
            }
        })
    }

    private fun schedule(call: Call<PeerRoster>) {
        if (read !== call) return
        read = null
        handler.postDelayed(refresh, 5_000)
    }

    private fun clearRoster(message: String) {
        roster = null
        picker.isEnabled = false
        campusId.isEnabled = false
        findViewById<LinearLayout>(R.id.peersRows).removeAllViews()
        status.text = message
    }

    private fun showRoster(data: PeerRoster) {
        val drill = data.activeDrill
        val previous = roster
        roster = data
        findViewById<TextView>(R.id.peersDrill).text = drill?.name ?: getString(R.string.checkpoint_no_drill)
        val activePoints = if (drill == null) emptyList() else data.points
        if (previous?.activeDrill?.id != drill?.id || previous?.points != data.points || picker.adapter == null) {
            val currentPoint = if (previous?.activeDrill?.id == drill?.id) {
                previous?.points?.getOrNull(picker.selectedItemPosition - 1)?.id
            } else null
            picker.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_item,
                listOf(getString(R.string.peers_select)) + activePoints.map { it.name }).apply {
                setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
            }
            picker.setSelection(activePoints.indexOfFirst { it.id == currentPoint } + 1)
        }
        val canReport = data.photoVerificationAvailable && activePoints.isNotEmpty()
        picker.isEnabled = canReport
        campusId.isEnabled = canReport
        val rows = findViewById<LinearLayout>(R.id.peersRows)
        rows.removeAllViews()
        for (peer in data.students) {
            rows.addView(TextView(this).apply {
                text = listOfNotNull(peer.name, peer.sections.joinToString(", "), peer.status,
                    peer.reportedPoint?.let {
                        getString(if (peer.status == "Verified safe") R.string.peers_reported_point else R.string.peers_pending_marshal, it)
                    }).joinToString("\n")
                textSize = 16f
                setPadding(0, 12.dp, 0, 4.dp)
            })
            if (drill != null && canReport && peer.status != "Verified safe" && peer.reportedPoint == null) {
                rows.addView(Button(this).apply {
                    setText(R.string.peers_report)
                    isAllCaps = false
                    setOnClickListener {
                        val point = activePoints.getOrNull(picker.selectedItemPosition - 1)
                        if (point == null) Toast.makeText(this@PeerReportActivity, R.string.peers_select, Toast.LENGTH_SHORT).show()
                        else confirm(peer, point, drill)
                    }
                })
            }
        }
    }

    private fun confirm(peer: PeerStudent, point: CheckpointPoint, drill: ActiveDrillDetails) {
        if (sending || pending != null) return
        val enteredId = campusId.text.toString().trim()
        if (enteredId != peer.id) {
            campusId.error = getString(R.string.peers_id_mismatch)
            campusId.requestFocus()
            return
        }
        AlertDialog.Builder(this).setMessage(getString(R.string.peers_confirm, peer.name, point.name))
            .setNegativeButton(android.R.string.cancel, null)
            .setPositiveButton(R.string.peers_camera) { _, _ ->
                pending = Report(enteredId, point.id, drill.id.toLong())
                camera.launch()
            }.show()
    }

    private fun send(photo: String) {
        val report = pending ?: return
        pending = null
        val bearer = token ?: return
        if (sending) return
        sending = true
        status.setText(R.string.peers_submitting)
        ApiClient.getService(this).reportPeer("Bearer $bearer",
            PeerPhotoReport(report.studentId, report.pointId, report.drillId, photo, consent = true))
            .enqueue(object : Callback<AuthResponse> {
                override fun onResponse(call: Call<AuthResponse>, response: Response<AuthResponse>) {
                    sending = false
                    if (isFinishing || isDestroyed) return
                    val message = if (response.isSuccessful) response.body()?.message ?: getString(R.string.peers_sent)
                    else response.campusError(getString(R.string.peers_unavailable))
                    if (response.isSuccessful) campusId.text.clear()
                    Toast.makeText(this@PeerReportActivity, message, Toast.LENGTH_LONG).show()
                    handler.removeCallbacks(refresh)
                    readPeers()
                }

                override fun onFailure(call: Call<AuthResponse>, error: Throwable) {
                    sending = false
                    if (!isFinishing && !isDestroyed) Toast.makeText(this@PeerReportActivity, R.string.peers_unavailable, Toast.LENGTH_LONG).show()
                }
            })
    }

    private val Int.dp get() = (this * resources.displayMetrics.density).toInt()
}
