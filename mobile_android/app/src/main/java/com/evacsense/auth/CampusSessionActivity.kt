package com.evacsense.auth

import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import retrofit2.Call
import retrofit2.Callback
import retrofit2.Response

abstract class CampusSessionActivity : AppCompatActivity() {
    private val sessionHandler = Handler(Looper.getMainLooper())
    private var sessionCheck: Call<AuthResponse>? = null
    private val validateSession = Runnable { validate() }

    override fun onResume() {
        super.onResume()
        if (!isFinishing) validate()
    }

    override fun onPause() {
        sessionCheck?.cancel()
        sessionCheck = null
        sessionHandler.removeCallbacks(validateSession)
        super.onPause()
    }

    private fun validate() {
        val prefs = getSharedPreferences("evacsense_prefs", MODE_PRIVATE)
        val token = prefs.getString("auth_token", null)
        if (token.isNullOrBlank()) {
            returnToLogin()
            return
        }
        val check = ApiClient.getService(this).validateToken("Bearer $token")
        sessionCheck = check
        check.enqueue(object : Callback<AuthResponse> {
            override fun onResponse(call: Call<AuthResponse>, response: Response<AuthResponse>) {
                if (sessionCheck !== call || isFinishing) return
                sessionCheck = null
                if (response.code() in listOf(401, 403) && prefs.getString("auth_token", null) == token) {
                    ApiClient.clearSession(this@CampusSessionActivity)
                    Toast.makeText(this@CampusSessionActivity, "Campus access ended. Sign in again.", Toast.LENGTH_LONG).show()
                    returnToLogin()
                } else sessionHandler.postDelayed(validateSession, 15_000)
            }

            override fun onFailure(call: Call<AuthResponse>, error: Throwable) {
                if (sessionCheck !== call || isFinishing) return
                sessionCheck = null
                sessionHandler.postDelayed(validateSession, 15_000)
            }
        })
    }

    protected fun returnToLogin() {
        startActivity(Intent(this, LoginActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
        finish()
    }
}
