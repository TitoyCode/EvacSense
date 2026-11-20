package com.evacsense.auth

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import retrofit2.Call
import retrofit2.Callback
import retrofit2.Response

class ConnectionActivity : AppCompatActivity() {
    private var testCall: Call<CampusAuth>? = null
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_connection)
        val input = findViewById<EditText>(R.id.serverUrlInput)
        val status = findViewById<TextView>(R.id.connectionStatus)
        input.setText(ApiClient.baseUrl(this))
        findViewById<Button>(R.id.settingsBackButton).setOnClickListener { finish() }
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
            if (url != ApiClient.baseUrl(this)) ApiClient.clearSession(this)
            getSharedPreferences("evacsense_prefs", MODE_PRIVATE).edit().putString("server_url", url).apply()
            ApiClient.reset()
            startActivity(Intent(this, LoginActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
            finish()
        }
    }
    override fun onDestroy() { testCall?.cancel(); super.onDestroy() }
}
