package com.evacsense.auth

import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import com.google.gson.JsonParser
import retrofit2.Call
import retrofit2.Callback
import retrofit2.Response

abstract class CampusSessionActivity : AppCompatActivity() {
    private val sessionHandler = Handler(Looper.getMainLooper())
    private var sessionCheck: Call<AuthResponse>? = null
    private var changingPassword = false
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
        if (changingPassword) return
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

    protected fun showChangePassword() {
        val prefs = getSharedPreferences("evacsense_prefs", MODE_PRIVATE)
        val token = prefs.getString("auth_token", null) ?: return
        val form = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val inset = (24 * resources.displayMetrics.density).toInt()
            setPadding(inset, inset / 2, inset, 0)
        }
        fun field(labelId: Int) = EditText(this).apply {
            setHint(labelId)
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            form.addView(this)
        }
        val current = field(R.string.password_current)
        val replacement = field(R.string.password_new)
        val confirmation = field(R.string.password_confirm)
        val dialog = AlertDialog.Builder(this).setTitle(R.string.password_change).setView(form)
            .setNegativeButton(android.R.string.cancel, null).setPositiveButton(R.string.password_change, null).create()
        dialog.setOnShowListener {
            val submit = dialog.getButton(AlertDialog.BUTTON_POSITIVE)
            submit.setOnClickListener {
                val oldPassword = current.text.toString()
                val newPassword = replacement.text.toString()
                if (oldPassword.isEmpty()) { current.error = getString(R.string.password_current); return@setOnClickListener }
                if (newPassword.trim().length < 12 || newPassword.length > 128) {
                    replacement.error = getString(R.string.password_length); return@setOnClickListener
                }
                if (newPassword != confirmation.text.toString()) {
                    confirmation.error = getString(R.string.password_mismatch); return@setOnClickListener
                }
                changingPassword = true
                sessionCheck?.cancel(); sessionCheck = null
                sessionHandler.removeCallbacks(validateSession)
                submit.isEnabled = false
                dialog.getButton(AlertDialog.BUTTON_NEGATIVE).isEnabled = false
                dialog.setCancelable(false)
                ApiClient.getService(this).changePassword("Bearer $token", CampusPasswordChange(oldPassword, newPassword))
                    .enqueue(object : Callback<AuthResponse> {
                        override fun onResponse(call: Call<AuthResponse>, response: Response<AuthResponse>) {
                            val updated = response.body()?.session?.token
                            changingPassword = false
                            if (response.isSuccessful && updated != null && prefs.getString("auth_token", null) == token) {
                                prefs.edit().putString("auth_token", updated).apply()
                                dialog.dismiss()
                                Toast.makeText(this@CampusSessionActivity, R.string.password_changed, Toast.LENGTH_LONG).show()
                            } else showFailure(response.campusError(getString(R.string.password_failed)))
                            if (!isFinishing && !isDestroyed) validate()
                        }

                        override fun onFailure(call: Call<AuthResponse>, error: Throwable) {
                            changingPassword = false
                            showFailure(getString(R.string.password_failed))
                            if (!isFinishing && !isDestroyed) validate()
                        }

                        private fun showFailure(message: String) {
                            if (!dialog.isShowing) return
                            current.error = message
                            submit.isEnabled = true
                            dialog.getButton(AlertDialog.BUTTON_NEGATIVE).isEnabled = true
                            dialog.setCancelable(true)
                        }
                    })
            }
        }
        dialog.show()
    }

    protected fun returnToLogin() {
        startActivity(Intent(this, LoginActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK))
        finish()
    }
}

internal fun Response<*>.campusError(fallback: String): String = runCatching {
    JsonParser.parseString(errorBody()?.string()).asJsonObject.get("message").asString
}.getOrDefault(fallback)
