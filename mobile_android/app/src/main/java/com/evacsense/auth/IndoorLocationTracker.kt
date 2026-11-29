package com.evacsense.auth

import android.Manifest
import android.annotation.SuppressLint
import android.content.*
import android.content.pm.PackageManager
import android.location.LocationManager
import android.net.wifi.WifiManager
import android.net.wifi.ScanResult
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import com.google.gson.JsonObject
import retrofit2.Call
import retrofit2.Callback
import retrofit2.Response

/** Foreground Wi-Fi observations only. No simulated APs, timed movement, or stale fixes. */
class IndoorLocationTracker(private val context: Context, private val service: AuthService, private val token: () -> String, private val listener: Listener) {
    interface Listener {
        fun onLocation(result: JsonObject, measuredAtMs: Long)
        fun onLocationState(state: String, message: String)
    }
    private val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
    private val locationManager = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
    private val handler = Handler(Looper.getMainLooper())
    private var active = false
    private var lastBatch = 0L
    private var lastConnectedProbe = 0L
    private var lastConnectedBssid: String? = null
    private var lastFix = 0L
    private var currentState = ""
    private var locatingCall: Call<JsonObject>? = null
    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == WifiManager.SCAN_RESULTS_AVAILABLE_ACTION && intent.getBooleanExtra(WifiManager.EXTRA_RESULTS_UPDATED, false)) readMeasurements()
        }
    }
    private fun state(value: String, message: String) {
        if (currentState == value) return
        currentState = value; listener.onLocationState(value, message)
    }
    private fun canLocate(): Boolean {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            state("permission_required", "Allow precise location to find your room automatically."); return false
        }
        if (!LocationManagerCompat.isLocationEnabled(locationManager)) { state("location_off", "Turn on location services to find your room."); return false }
        if (!wifi.isWifiEnabled) { state("wifi_off", "Turn on Wi-Fi to detect your indoor location."); return false }
        return true
    }
    private val scanTick = object : Runnable {
        @SuppressLint("MissingPermission")
        override fun run() {
            if (!active) return
            if (canLocate()) {
                readMeasurements()
                try { wifi.startScan() } catch (_: SecurityException) { state("permission_required", "Allow precise location to find your room automatically.") }
            }
            handler.postDelayed(this, IndoorFixPolicy.SCAN_INTERVAL_MS)
        }
    }
    private val freshnessTick = object : Runnable {
        override fun run() {
            if (!active) return
            if (canLocate()) {
                if (lastFix > 0 && !IndoorFixPolicy.isFresh(lastFix, SystemClock.elapsedRealtime())) {
                    lastFix = 0
                    state("stale", "Location signal lost. Guidance will resume automatically when your position is detected.")
                }
                readMeasurements()
            }
            handler.postDelayed(this, 2000)
        }
    }
    fun start() {
        if (active) return
        active = true; lastBatch = 0; lastFix = 0
        lastConnectedBssid = null; lastConnectedProbe = 0
        state("locating", "Finding your indoor location…")
        ContextCompat.registerReceiver(context, receiver, IntentFilter(WifiManager.SCAN_RESULTS_AVAILABLE_ACTION), ContextCompat.RECEIVER_EXPORTED)
        handler.post(scanTick); handler.post(freshnessTick)
    }
    @SuppressLint("MissingPermission")
    fun retry() {
        if (!active || !canLocate()) return
        readMeasurements()
        try { wifi.startScan() } catch (_: SecurityException) { state("permission_required", "Allow precise location to check the Wi-Fi signal.") }
    }
    fun stop() {
        if (!active) return
        active = false; locatingCall?.cancel(); locatingCall = null
        handler.removeCallbacks(scanTick); handler.removeCallbacks(freshnessTick)
        context.unregisterReceiver(receiver)
    }
    @SuppressLint("MissingPermission")
    private fun freshScan(now: Long): List<ScanResult> {
        if (!active || !canLocate()) return emptyList()
        val results = try { wifi.scanResults } catch (_: SecurityException) { return emptyList() }
        return results.filter { IndoorFixPolicy.isFresh(it.timestamp / 1000, now) && it.level in -85..-20 }
            .distinctBy { it.BSSID }.sortedByDescending { it.level }.take(256)
    }

    fun assistanceScans(): List<WifiScan> =
        freshScan(SystemClock.elapsedRealtime()).map { WifiScan(it.BSSID, it.level) }

    fun connectedWifi(): WifiScan? = if (active) ConnectedWifi.read(context) else null

    private fun readMeasurements() {
        if (locatingCall != null) return
        val now = SystemClock.elapsedRealtime()
        if (!active || !canLocate()) return
        val fresh = freshScan(now)
        val scanTime = fresh.minOfOrNull { it.timestamp / 1000 }
        val connected = connectedWifi()
        if (scanTime == null && connected == null) {
            if (lastFix == 0L) state("unavailable", "Waiting for an indoor location signal. Keep Wi-Fi and location enabled.")
            return
        }
        val batch = fresh.maxOfOrNull { it.timestamp / 1000 } ?: 0L
        val connectionChanged = connected?.macAddress != lastConnectedBssid
        val connectedProbeDue = connected != null && now - lastConnectedProbe >= 8_000
        if (!connectionChanged && !connectedProbeDue && !IndoorFixPolicy.isNewBatch(batch, lastBatch, now)) return
        lastBatch = maxOf(lastBatch, batch)
        lastConnectedBssid = connected?.macAddress
        lastConnectedProbe = now
        val call = service.locateIndoors(token(), ScanPresenceRequest(fresh.map { WifiScan(it.BSSID, it.level) }, connected))
        locatingCall = call
        call.enqueue(object : Callback<JsonObject> {
            override fun onResponse(call: Call<JsonObject>, response: Response<JsonObject>) {
                if (locatingCall !== call || !active) return
                locatingCall = null
                if (!canLocate()) return
                val body = response.body()
                val location = body?.get("location")?.takeIf { it.isJsonObject }?.asJsonObject
                val checkpoint = body?.get("checkpointArrival")?.takeIf { it.isJsonObject }?.asJsonObject
                val fromConnection = location?.get("method")?.asString == "wifi-connected-floor"
                    || location?.get("connected")?.asBoolean == true || checkpoint?.get("connected")?.asBoolean == true
                val measuredAt = if (fromConnection) now else scanTime ?: now
                if (!IndoorFixPolicy.isFresh(measuredAt, SystemClock.elapsedRealtime())) { state("stale", "Location signal expired. Waiting for a fresh measurement."); return }
                if (!response.isSuccessful || body?.get("status")?.asString != "success") {
                    state("connection_error", if (response.code() in listOf(401, 403)) "Your session expired. Sign in again." else "Cannot check your position with the campus server. Retrying automatically.")
                } else if (body.get("location")?.isJsonObject != true && body.get("checkpointArrival")?.isJsonObject != true) {
                    lastFix = 0; state("unavailable", "Waiting for a reliable indoor signal. Your location will appear automatically.")
                } else {
                    lastFix = measuredAt; currentState = "tracking"; listener.onLocation(body, measuredAt)
                }
            }
            override fun onFailure(call: Call<JsonObject>, t: Throwable) {
                if (locatingCall !== call || !active) return
                locatingCall = null
                if (!call.isCanceled) state("connection_error", "Connection lost. Automatic guidance will resume after reconnection.")
            }
        })
    }
}
