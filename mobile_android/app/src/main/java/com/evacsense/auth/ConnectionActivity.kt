package com.evacsense.auth

import android.Manifest
import android.content.ClipData
import android.content.ClipboardManager

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import retrofit2.Call
import retrofit2.Callback
import retrofit2.Response

class ConnectionActivity : AppCompatActivity() {
    private var testCall: Call<CampusAuth>? = null
    private val routerPermission = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        showConnectedRouter()
    }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_connection)
        val input = findViewById<EditText>(R.id.serverUrlInput)
        val status = findViewById<TextView>(R.id.connectionStatus)
        input.setText(ApiClient.connectionUrl(this))
        if (ApiClient.campusDirectory(this) != null) status.setText(R.string.connection_automatic_enabled)
        findViewById<Button>(R.id.settingsBackButton).setOnClickListener { finish() }
        findViewById<Button>(R.id.readRouterButton).setOnClickListener {
            if (ConnectedWifi.hasPermission(this)) showConnectedRouter()
            else routerPermission.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
        }
        findViewById<Button>(R.id.copyRouterButton).setOnClickListener {
            val router = showConnectedRouter() ?: return@setOnClickListener
            getSystemService(ClipboardManager::class.java)?.setPrimaryClip(ClipData.newPlainText("Router BSSID", router.macAddress))
            findViewById<TextView>(R.id.routerStatus).text = getString(R.string.connection_router_copied, router.macAddress)
        }
        findViewById<Button>(R.id.emulatorAddressButton).apply {
            visibility = if (BuildConfig.DEBUG) View.VISIBLE else View.GONE
            setOnClickListener { input.setText("http://10.0.2.2:5000/") }
        }
        findViewById<Button>(R.id.testConnectionButton).setOnClickListener {
            val url = try { ServerAddress.normalize(input.text.toString()) } catch (e: IllegalArgumentException) { input.error = e.message; return@setOnClickListener }
            testCall?.cancel()
            status.text = "Testing $url …"
            testCall = ApiClient.create(url).getCampusAuth().also { call -> call.enqueue(object : Callback<CampusAuth> {
                override fun onResponse(call: Call<CampusAuth>, response: Response<CampusAuth>) {
                    if (isDestroyed || call !== testCall) return
                    val campus = response.body()
                    status.text = if (response.isSuccessful && !campus?.name.isNullOrBlank()) "Connected to ${campus?.name} at $url" else "This address did not return an EvacSense campus."
                }
                override fun onFailure(call: Call<CampusAuth>, t: Throwable) { if (!isDestroyed && call === testCall && !call.isCanceled) status.text = "Cannot reach $url. Check the address, Wi-Fi, and backend service." }
            }) }
        }
        findViewById<Button>(R.id.saveConnectionButton).setOnClickListener {
            val url = try { ServerAddress.normalize(input.text.toString()) } catch (e: IllegalArgumentException) { input.error = e.message; return@setOnClickListener }
            if (url != ApiClient.connectionUrl(this)) ApiClient.clearSession(this)
            getSharedPreferences("evacsense_prefs", MODE_PRIVATE).edit().putString("server_url", url).apply()
            returnToSignIn()
        }
        findViewById<Button>(R.id.automaticCampusButton).apply {
            visibility = if (BuildConfig.AUTOMATIC_CAMPUS && ApiClient.campusDirectory(this@ConnectionActivity) == null) View.VISIBLE else View.GONE
            setOnClickListener {
                ApiClient.clearSession(this@ConnectionActivity)
                getSharedPreferences("evacsense_prefs", MODE_PRIVATE).edit().remove("server_url").apply()
                returnToSignIn()
            }
        }
    }

    private fun showConnectedRouter(): WifiScan? {
        val router = ConnectedWifi.read(this)
        findViewById<Button>(R.id.copyRouterButton).visibility = if (router == null) View.GONE else View.VISIBLE
        findViewById<TextView>(R.id.routerStatus).text = if (router != null) router.macAddress
            else getString(if (ConnectedWifi.hasPermission(this)) R.string.connection_router_unavailable else R.string.connection_router_permission)
        return router
    }

    private fun returnToSignIn() {
        ApiClient.reset()
        startActivity(Intent(this, LoginActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
        finish()
    }
    override fun onDestroy() { testCall?.cancel(); super.onDestroy() }
}
