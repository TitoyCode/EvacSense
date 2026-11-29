package com.evacsense.auth

import android.annotation.SuppressLint
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.webkit.*
import android.content.Intent
import android.Manifest
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import android.os.SystemClock
import android.widget.Button
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import com.google.gson.JsonArray
import com.google.gson.JsonObject
import retrofit2.Call
import retrofit2.Callback
import retrofit2.Response
import java.io.ByteArrayInputStream
import java.time.Instant

/** The shared local renderer receives building data, never credentials. */
class NavigationActivity : CampusSessionActivity(), IndoorLocationTracker.Listener {
    private lateinit var map: WebView
    private val handler = Handler(Looper.getMainLooper())
    private val prefs by lazy { getSharedPreferences("evacsense_prefs", MODE_PRIVATE) }
    private val service by lazy { ApiClient.getService(this) }
    private val token get() = "Bearer ${prefs.getString("auth_token", "")}" 
    private var nodes = JsonArray()
    private var citDirectory = false
    private var campusDirectory: JsonObject? = null
    private var edges = JsonArray()
    private var route: JsonObject? = null
    private var origin = ""
    private var location: JsonObject? = null
    private var checkpointArrival: JsonObject? = null
    private var measuredAt = 0L
    private var locationState = "locating"
    private var locationMessage = "Finding your indoor location…"
    private lateinit var tracker: IndoorLocationTracker
    private var requestedPermission = false
    private var error: String? = null
    private var loading = false
    private var ready = false
    private var active = false
    private var requestVersion = 0
    private val calls = mutableListOf<Call<*>>()
    private val locationPermission = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        if (active && hasLocationPermission()) tracker.start()
        else onLocationState("permission_required", "Allow precise location to find your room automatically.")
    }
    private fun hasLocationPermission() = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
    private val poll = object : Runnable {
        override fun run() { if (active) { refreshMap(); handler.postDelayed(this, 10000) } }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_navigation)
        requestedPermission = savedInstanceState?.getBoolean("requested_permission") ?: false
        tracker = IndoorLocationTracker(this, service, { token }, this)
        map = findViewById(R.id.buildingMap)
        map.settings.apply { javaScriptEnabled = true; allowFileAccess = false; allowContentAccess = false; domStorageEnabled = false; setSupportMultipleWindows(false) }
        map.addJavascriptInterface(MapBridge(), "MapBridge")
        map.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?) = true
            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse {
                val uri = request?.url
                if (uri?.scheme == "https" && uri.host == "appassets.androidplatform.net") {
                    return when (uri.path) {
                        "/map/index.html" -> WebResourceResponse("text/html", "UTF-8", assets.open("map/index.html"))
                        "/map/map.js" -> WebResourceResponse("application/javascript", "UTF-8", assets.open("map/map.js"))
                        "/map/plan" -> floorPlanResponse(uri)
                        else -> WebResourceResponse("text/plain", "UTF-8", ByteArrayInputStream(byteArrayOf()))
                    }
                }
                return WebResourceResponse("text/plain", "UTF-8", ByteArrayInputStream(byteArrayOf()))
            }
        }
        findViewById<Button>(R.id.backButton).setOnClickListener { finish() }
        findViewById<Button>(R.id.distressButton).setOnClickListener { confirmDistress() }
        findViewById<Button>(R.id.assemblyButton).setOnClickListener { startActivity(Intent(this, CheckInActivity::class.java)) }
        map.loadUrl("https://appassets.androidplatform.net/map/index.html")
    }

    private fun floorPlanResponse(uri: Uri): WebResourceResponse {
        val building = uri.getQueryParameter("building")
        val floor = uri.getQueryParameter("floor")?.toIntOrNull()
        // This callback runs off the UI thread. Keep authenticated traffic in the native client.
        val body = if (!building.isNullOrBlank() && building.length <= 150 && floor != null) {
            try { service.getFloorPlan(token, building, floor).execute().body()?.toString() }
            catch (_: java.io.IOException) { null }
        } else null
        val json = body ?: """{"status":"error"}"""
        return WebResourceResponse("application/json", "UTF-8", ByteArrayInputStream(json.toByteArray(Charsets.UTF_8)))
    }
    inner class MapBridge {
        @JavascriptInterface fun ready() { runOnUiThread { ready = true; publish() } }
        @JavascriptInterface fun refresh() { runOnUiThread { refreshMap(); tracker.retry() } }
        @JavascriptInterface fun enableLocation() { runOnUiThread { this@NavigationActivity.enableLocation() } }
        @JavascriptInterface fun checkIn() {
            runOnUiThread { if (active && checkpointArrival != null) startActivity(Intent(this@NavigationActivity, CheckInActivity::class.java)) }
        }
    }
    private fun publish() {
        if (!ready || isFinishing || isDestroyed) return
        val data = JsonObject().apply {
            add("nodes", nodes); add("edges", edges); add("route", route)
            addProperty("citDirectory", citDirectory)
            add("campusDirectory", campusDirectory)
            addProperty("origin", origin); addProperty("error", error); addProperty("loading", loading)
            add("location", location); addProperty("locationState", locationState); addProperty("locationMessage", locationMessage)
            add("checkpointArrival", checkpointArrival)
        }
        map.evaluateJavascript("window.receiveMap && window.receiveMap($data)", null)
    }
    private fun cancelRequests() { requestVersion++; calls.forEach { it.cancel() }; calls.clear(); loading = false }
    private fun refreshMap() {
        if (loading || !active) return
        loading = true; val version = ++requestVersion
        if (nodes.size() == 0) publish()
        fetch(service.getMapNodes(token), version) { nodeData ->
            fetch(service.getMapEdges(token), version) { edgeData ->
                val nextNodes = nodeData.getAsJsonArray("nodes") ?: JsonArray()
                val nextEdges = edgeData.getAsJsonArray("edges") ?: JsonArray()
                val changed = nodes.size() > 0 && (nodes != nextNodes || edges != nextEdges)
                nodes = nextNodes
                citDirectory = nodeData.get("citDirectory")?.asBoolean == true
                campusDirectory = nodeData.get("campusDirectory")?.takeIf { it.isJsonObject }?.asJsonObject
                edges = nextEdges
                val canRoute = origin.isNotEmpty() && locationState == "tracking" && IndoorFixPolicy.isFresh(measuredAt, SystemClock.elapsedRealtime())
                if (canRoute && (changed || error != null)) {
                    val requestedFix = measuredAt
                    fetch(service.getMapRoute(token, origin), version) { routeData ->
                        if (measuredAt == requestedFix) route = routeData.getAsJsonObject("route")
                        error = null; loading = false; publish()
                    }
                } else {
                    if (!canRoute) route = null
                    error = null; loading = false; publish()
                }
            }
        }
    }
    private fun fetch(call: Call<JsonObject>, version: Int, success: (JsonObject) -> Unit) {
        calls.add(call)
        call.enqueue(object : Callback<JsonObject> {
            override fun onResponse(call: Call<JsonObject>, response: Response<JsonObject>) {
                calls.remove(call)
                if (version != requestVersion || !active) return
                val body = response.body()
                if (response.isSuccessful && body != null && body.get("status")?.asString == "success") success(body)
                else fail(when (response.code()) {
                    401, 403 -> "Your session expired. Sign in again."
                    404 -> "No available route from this location. Follow marshal instructions or request assistance."
                    else -> "The server could not update this plan. Tap refresh to retry."
                })
            }
            override fun onFailure(call: Call<JsonObject>, t: Throwable) {
                calls.remove(call)
                if (version == requestVersion && active && !call.isCanceled) fail("Connection lost. Walking guidance is paused until the plan can be checked. Follow posted exit signs and marshal instructions.")
            }
        })
    }
    private fun fail(message: String) { route = null; loading = false; error = message; publish() }
    override fun onLocation(result: JsonObject, measuredAtMs: Long) {
        if (!active) return
        location = result.get("location")?.takeIf { it.isJsonObject }?.asJsonObject
        checkpointArrival = result.get("checkpointArrival")?.takeIf { it.isJsonObject }?.asJsonObject
        measuredAt = measuredAtMs
        origin = location?.get("roomId")?.asString ?: ""
        locationState = if (checkpointArrival != null) "checkpoint" else "tracking"
        locationMessage = if (checkpointArrival != null) "Checkpoint Wi-Fi detected" else "Indoor position estimated from campus Wi-Fi"
        route = result.get("route")?.takeUnless { it.isJsonNull }?.asJsonObject
        error = if (route == null) result.get("message")?.asString else null
        publish()
    }
    override fun onLocationState(state: String, message: String) {
        locationState = state; locationMessage = message
        location = null; checkpointArrival = null; origin = ""; route = null; measuredAt = 0; error = null
        publish()
    }
    private fun enableLocation() {
        when {
            locationState == "wifi_off" -> startActivity(Intent(Settings.ACTION_WIFI_SETTINGS))
            locationState == "location_off" -> startActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS))
            !hasLocationPermission() && requestedPermission && !shouldShowRequestPermissionRationale(Manifest.permission.ACCESS_FINE_LOCATION) -> startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
            !hasLocationPermission() -> requestLocationPermission()
            else -> { tracker.stop(); tracker.start() }
        }
    }
    private fun requestLocationPermission() {
        requestedPermission = true
        locationPermission.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
    }
    private fun confirmDistress() {
        val userId = prefs.getString("user_id", null) ?: return
        val reportedLocation = checkpointArrival?.get("name")?.asString
            ?: location?.get("name")?.asString ?: "Location unavailable"
        AlertDialog.Builder(this).setTitle("Request assistance?")
            .setMessage("Send your available Wi-Fi location to the drill coordinator. Current estimate: $reportedLocation.")
            .setNegativeButton("Cancel", null).setPositiveButton("Send alert") { _, _ ->
                val button = findViewById<Button>(R.id.distressButton); button.isEnabled = false
                service.submitDistressAlert(token, DistressRequest(userId, reportedLocation, Instant.now().toString(),
                    tracker.assistanceScans(), tracker.connectedWifi())).enqueue(object : Callback<DistressResponse> {
                    override fun onResponse(call: Call<DistressResponse>, response: Response<DistressResponse>) {
                        button.isEnabled = true
                        Toast.makeText(this@NavigationActivity, if (response.isSuccessful && response.body()?.status == "success")
                            response.body()?.message ?: "Assistance alert sent."
                        else "Alert was not sent. Contact a marshal directly.", Toast.LENGTH_LONG).show()
                    }
                    override fun onFailure(call: Call<DistressResponse>, t: Throwable) { button.isEnabled = true; Toast.makeText(this@NavigationActivity, "No connection. Alert was not sent. Contact a marshal directly.", Toast.LENGTH_LONG).show() }
                })
            }.show()
    }
    override fun onResume() {
        super.onResume(); active = true; handler.post(poll)
        if (hasLocationPermission()) tracker.start() else if (!requestedPermission) requestLocationPermission()
        else onLocationState("permission_required", "Allow precise location to find your room automatically.")
    }
    override fun onPause() { active = false; tracker.stop(); handler.removeCallbacks(poll); cancelRequests(); super.onPause() }
    override fun onSaveInstanceState(outState: Bundle) { outState.putBoolean("requested_permission", requestedPermission); super.onSaveInstanceState(outState) }
    override fun onDestroy() { map.removeJavascriptInterface("MapBridge"); map.destroy(); super.onDestroy() }
}
