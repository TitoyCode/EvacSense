package com.evacsense.auth

import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Spinner
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import retrofit2.Call
import retrofit2.Callback
import retrofit2.Response

class TeacherCheckpointActivity : CampusSessionActivity() {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var pointPicker: Spinner
    private lateinit var status: TextView
    private var points = emptyList<CheckpointPoint>()
    private var selected = ""
    private var studentQuery = ""
    private var last: TeacherCheckpoint? = null
    private var active = false
    private var busy = false
    private var read: Call<TeacherCheckpoint>? = null
    private val poll = object : Runnable {
        override fun run() { refresh(); handler.postDelayed(this, 5_000) }
    }

    private val picker = registerForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null || busy) return@registerForActivityResult
        busy = true
        Thread {
            val parsed = runCatching {
                val input = requireNotNull(contentResolver.openInputStream(uri))
                val text = input.bufferedReader().use { reader ->
                    val contents = StringBuilder()
                    val buffer = CharArray(4096)
                    while (true) {
                        val count = reader.read(buffer)
                        if (count < 0) break
                        require(contents.length + count <= 100_000)
                        contents.append(buffer, 0, count)
                    }
                    contents.toString()
                }
                val ids = text.trimStart('\uFEFF').lineSequence().map { it.split(',', '\t', limit = 2)[0].trim().trim('"') }
                    .filter { it.isNotEmpty() }.toMutableList()
                if (ids.firstOrNull()?.matches(Regex("(?:student[ _-]?id|campus[ _-]?id|id)", RegexOption.IGNORE_CASE)) == true) ids.removeAt(0)
                ids.distinct().also { require(it.size in 1..250 && it.all(ID_PATTERN::matches)) }
            }
            runOnUiThread {
                if (isDestroyed || isFinishing) return@runOnUiThread
                val ids = parsed.getOrNull()
                if (ids == null) { busy = false; status.setText(R.string.checkpoint_invalid_file) }
                else upload(ids)
            }
        }.start()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_teacher_checkpoint)
        pointPicker = findViewById(R.id.checkpointPicker)
        status = findViewById(R.id.checkpointStatus)
        selected = savedInstanceState?.getString("point").orEmpty()
        studentQuery = savedInstanceState?.getString("student").orEmpty()
        val search = findViewById<EditText>(R.id.checkpointStudentId)
        search.setText(studentQuery)
        findViewById<Button>(R.id.checkpointBack).setOnClickListener { finish() }
        findViewById<Button>(R.id.checkpointUpload).setOnClickListener {
            if (!busy) picker.launch(arrayOf("text/*", "application/csv", "application/vnd.ms-excel"))
        }
        findViewById<Button>(R.id.checkpointFind).setOnClickListener {
            val id = search.text.toString().trim()
            if (id.isNotEmpty() && !ID_PATTERN.matches(id)) { search.error = getString(R.string.checkpoint_bad_id); return@setOnClickListener }
            studentQuery = id
            refreshNow()
        }
        pointPicker.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onNothingSelected(parent: AdapterView<*>?) = Unit
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                val point = points.getOrNull(position - 1)?.id.orEmpty()
                if (point != selected) { selected = point; last = null; refreshNow() }
            }
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putString("point", selected)
        outState.putString("student", studentQuery)
        super.onSaveInstanceState(outState)
    }

    override fun onResume() { super.onResume(); active = true; handler.post(poll) }

    override fun onPause() {
        active = false; handler.removeCallbacks(poll); read?.cancel(); read = null
        super.onPause()
    }

    private fun token() = getSharedPreferences("evacsense_prefs", MODE_PRIVATE).getString("auth_token", null)

    private fun refreshNow() { read?.cancel(); read = null; refresh() }

    private fun refresh() {
        if (!active || read != null) return
        val bearer = token() ?: return
        val call = ApiClient.getService(this).checkpoint("Bearer $bearer", selected, studentQuery)
        read = call
        call.enqueue(object : Callback<TeacherCheckpoint> {
            override fun onResponse(call: Call<TeacherCheckpoint>, response: Response<TeacherCheckpoint>) {
                if (read !== call) return
                read = null
                val data = response.body()
                if (!response.isSuccessful || data == null) {
                    status.text = response.campusError(getString(R.string.checkpoint_unavailable))
                    return
                }
                render(data)
            }
            override fun onFailure(call: Call<TeacherCheckpoint>, failure: Throwable) {
                if (read !== call) return
                read = null
                status.setText(R.string.checkpoint_unavailable)
            }
        })
    }

    private fun render(data: TeacherCheckpoint) {
        if (pointPicker.adapter == null || points != data.points) {
            points = data.points
            val index = points.indexOfFirst { it.id == selected } + 1
            if (index == 0) selected = ""
            pointPicker.adapter = ArrayAdapter(this, android.R.layout.simple_spinner_dropdown_item,
                listOf(getString(R.string.checkpoint_select)) + points.map { it.name })
            pointPicker.setSelection(index)
        }
        val drill = data.activeDrill
        findViewById<TextView>(R.id.checkpointDrill).text = drill?.name ?: getString(R.string.checkpoint_no_drill)
        findViewById<Button>(R.id.checkpointFind).isEnabled = drill != null && selected.isNotEmpty()
        if (last == data) return
        last = data
        val currentPoint = points.find { it.id == selected }
        val list = findViewById<LinearLayout>(R.id.checkpointRows)
        list.removeAllViews()
        for ((isClass, label) in listOf(true to R.string.checkpoint_my_class, false to R.string.checkpoint_others)) {
            list.addView(TextView(this).apply { setText(label); textSize = 18f })
            for (student in data.students.filter { it.inClass == isClass }) {
                list.addView(TextView(this).apply {
                    text = "${student.name} · ${student.id}\n" + when {
                        student.safeAt != null -> getString(R.string.checkpoint_safe)
                        student.reportedPoint != null -> getString(R.string.peers_pending_marshal, student.reportedPoint)
                        student.verifiedAt != null -> getString(R.string.checkpoint_verified, student.checkpointName.orEmpty(), student.verifiedBy.orEmpty())
                        else -> getString(R.string.checkpoint_pending)
                    } + if (student.safeAt != null && student.checkpointName != null) "\n${student.checkpointName}" else ""
                    textSize = 15f
                    setPadding(0, 10, 0, 6)
                })
                if (drill == null || student.safeAt != null || student.reportedPoint != null) continue
                if (student.inClass && student.verifiedAt != null) {
                    list.addView(Button(this).apply {
                        setText(R.string.checkpoint_mark_safe); isAllCaps = false
                        setOnClickListener { action("safe", student.id) }
                    })
                } else if (student.verifiedAt == null && currentPoint != null) {
                    list.addView(Button(this).apply {
                        setText(R.string.checkpoint_verify); isAllCaps = false
                        setOnClickListener {
                            AlertDialog.Builder(this@TeacherCheckpointActivity)
                                .setMessage(getString(R.string.checkpoint_confirm, student.name, currentPoint.name))
                                .setNegativeButton(android.R.string.cancel, null)
                                .setPositiveButton(R.string.checkpoint_verify) { _, _ -> action("verify", student.id) }.show()
                        }
                    })
                }
            }
        }
        if (studentQuery.isNotEmpty() && drill != null && data.students.none { it.id == studentQuery }) status.setText(R.string.checkpoint_not_found)
    }

    private fun action(kind: String, studentId: String) {
        if (busy) return
        val drill = last?.activeDrill ?: return
        val bearer = token() ?: return
        busy = true
        runChange(ApiClient.getService(this).checkpointAction("Bearer $bearer", kind, CheckpointAction(studentId, selected, drill.id.toLong()))) {
            it.message ?: getString(R.string.checkpoint_saved)
        }
    }

    private fun upload(ids: List<String>) {
        val bearer = token() ?: run { busy = false; return }
        runChange(ApiClient.getService(this).uploadClassList("Bearer $bearer", ClassListUpload(ids))) {
            getString(R.string.checkpoint_uploaded, it.studentIds.size)
        }
    }

    private fun <T> runChange(call: Call<T>, completed: (T) -> String) {
        call.enqueue(object : Callback<T> {
            override fun onResponse(call: Call<T>, response: Response<T>) {
                busy = false
                if (isDestroyed || isFinishing) return
                val data = response.body()
                status.text = if (response.isSuccessful && data != null) completed(data)
                    else response.campusError(getString(R.string.checkpoint_unavailable))
                refreshNow()
            }
            override fun onFailure(call: Call<T>, error: Throwable) {
                busy = false
                if (!isDestroyed && !isFinishing) status.setText(R.string.checkpoint_unavailable)
            }
        })
    }

    companion object { private val ID_PATTERN = Regex("[A-Za-z0-9_-]{1,64}") }
}
