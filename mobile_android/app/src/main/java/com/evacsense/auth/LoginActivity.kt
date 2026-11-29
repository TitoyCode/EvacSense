package com.evacsense.auth

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.CancellationSignal
import android.text.method.PasswordTransformationMethod
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.credentials.CredentialManager
import androidx.credentials.CredentialManagerCallback
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetCredentialResponse
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import com.google.android.gms.common.SignInButton
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.gson.JsonParser
import retrofit2.Call
import retrofit2.Callback
import retrofit2.Response

class LoginActivity : AppCompatActivity() {

    private lateinit var emailInput: EditText
    private lateinit var passwordInput: EditText
    private lateinit var passwordToggle: android.widget.ImageView
    private lateinit var loginButton: Button
    private lateinit var googleButton: SignInButton
    private var credentialRequest: CancellationSignal? = null
    private lateinit var recoveryButton: TextView
    private lateinit var errorText: TextView
    private lateinit var loadingProgress: ProgressBar
    
    private lateinit var goToRegisterButton: TextView

    private lateinit var authService: AuthService
    
    private var isPasswordVisible = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_login)

        // Initialize UI Elements
        emailInput = findViewById(R.id.emailInput)
        passwordInput = findViewById(R.id.passwordInput)
        passwordToggle = findViewById(R.id.passwordToggle)
        loginButton = findViewById(R.id.loginButton)
        googleButton = findViewById(R.id.googleLoginButton)
        googleButton.setSize(SignInButton.SIZE_WIDE)
        googleButton.setColorScheme(SignInButton.COLOR_LIGHT)
        recoveryButton = findViewById(R.id.recoveryButton)
        errorText = findViewById(R.id.errorText)
        loadingProgress = findViewById(R.id.loadingProgress)
        goToRegisterButton = findViewById(R.id.goToRegisterButton)

        passwordToggle.setOnClickListener {
            val cursor = passwordInput.selectionEnd.coerceIn(0, passwordInput.length())
            isPasswordVisible = !isPasswordVisible
            passwordInput.transformationMethod = if (isPasswordVisible) null else PasswordTransformationMethod.getInstance()
            passwordToggle.setImageResource(if (isPasswordVisible) R.drawable.ic_password_hide else R.drawable.ic_password_show)
            passwordToggle.contentDescription = getString(if (isPasswordVisible) R.string.login_hide_password else R.string.login_show_password)
            passwordInput.setSelection(cursor)
        }

        // Initialize dynamic API Service
        authService = ApiClient.getService(this)
        if (ApiClient.campusDirectory(this) != null) {
            findViewById<View>(R.id.demoLoginFields).visibility = View.VISIBLE
            goToRegisterButton.visibility = View.VISIBLE
            goToRegisterButton.setText(R.string.campus_register)
            goToRegisterButton.setOnClickListener { openCampusRegistration() }
        } else {
            loadSignInOptions()
        }

        findViewById<Button>(R.id.connectionButton).setOnClickListener {
            startActivity(Intent(this, ConnectionActivity::class.java))
        }

        // Check if token exists in SharedPreferences for session auto-login
        checkExistingSession()

        // Set Click Listeners
        loginButton.setOnClickListener { handleLogin() }
        googleButton.setOnClickListener { handleGoogleLogin() }
        recoveryButton.setOnClickListener { handleAccountRecovery() }




    }

    private fun loadSignInOptions() {
        authService.getCampusAuth().enqueue(object : Callback<CampusAuth> {
            override fun onResponse(call: Call<CampusAuth>, response: Response<CampusAuth>) {
                if (isFinishing || isDestroyed) return
                val campus = response.body()
                val demo = campus?.demoAuth == true
                val google = campus?.google == true
                val manual = campus?.manualAccounts == true
                findViewById<View>(R.id.demoLoginFields).visibility = if (demo || manual) View.VISIBLE else View.GONE
                recoveryButton.visibility = if (demo) View.VISIBLE else View.GONE
                val registration = campus?.registration == true && google
                val campusRegistration = campus?.campusRegistration == true
                goToRegisterButton.visibility = if (demo || registration || campusRegistration) View.VISIBLE else View.GONE
                goToRegisterButton.setText(R.string.campus_register)
                goToRegisterButton.setOnClickListener {
                    if (campusRegistration) {
                        openCampusRegistration()
                    } else if (!registration) {
                        startActivity(Intent(this@LoginActivity, RegisterActivity::class.java))
                    } else {
                        val registrationPage = Uri.parse(ApiClient.baseUrl(this@LoginActivity)).buildUpon().fragment("register").build()
                        runCatching { startActivity(Intent(Intent.ACTION_VIEW, registrationPage)) }
                            .onFailure { showError("Open your campus website to request access.") }
                    }
                }
                googleButton.visibility = if (google) View.VISIBLE else View.GONE
                if (!demo && !manual && !google) showError("Campus sign-in is unavailable. Check Connection settings.")
            }
            override fun onFailure(call: Call<CampusAuth>, error: Throwable) {
                if (!isFinishing && !isDestroyed) showError("Cannot reach your campus. Check Connection settings.")
            }
        })
    }

    private fun openCampusRegistration() {
        startActivity(Intent(this, RegisterActivity::class.java).putExtra(RegisterActivity.CAMPUS_REGISTRATION, true))
    }

    private fun handleGoogleLogin() {
        errorText.visibility = View.GONE
        showLoading(true)
        authService.googleChallenge().enqueue(object : Callback<GoogleChallenge> {
            override fun onResponse(call: Call<GoogleChallenge>, response: Response<GoogleChallenge>) {
                if (isFinishing || isDestroyed) return
                val challenge = response.body()
                if (!response.isSuccessful || challenge == null) {
                    showLoading(false); showError("Google sign-in is unavailable on this campus."); return
                }
                requestGoogleCredential(challenge)
            }
            override fun onFailure(call: Call<GoogleChallenge>, error: Throwable) {
                if (!isFinishing && !isDestroyed) {
                    showLoading(false); showError("Cannot reach your campus. Check Connection settings.")
                }
            }
        })
    }

    private fun requestGoogleCredential(challenge: GoogleChallenge) {
        val option = GetSignInWithGoogleOption.Builder(challenge.clientId).setNonce(challenge.nonce).build()
        val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
        val cancellation = CancellationSignal()
        credentialRequest = cancellation
        CredentialManager.create(this).getCredentialAsync(this, request, cancellation, ContextCompat.getMainExecutor(this),
            object : CredentialManagerCallback<GetCredentialResponse, GetCredentialException> {
                override fun onResult(result: GetCredentialResponse) {
                    if (isFinishing || isDestroyed) return
                    val credential = result.credential
                    if (credential is CustomCredential && credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
                        val token = runCatching { GoogleIdTokenCredential.createFrom(credential.data).idToken }.getOrNull()
                        if (token != null) {
                            authenticate(authService.googleLogin(GoogleLoginRequest(token)))
                            return
                        }
                    }
                    showLoading(false); showError("Google did not return a valid sign-in credential.")
                }

                override fun onError(error: GetCredentialException) {
                    if (isFinishing || isDestroyed) return
                    showLoading(false)
                    if (error !is GetCredentialCancellationException) showError("Google sign-in could not open. Use an enrolled Google Workspace account.")
                }
            })
    }

    private fun checkExistingSession() {
        val sharedPref = getSharedPreferences("evacsense_prefs", Context.MODE_PRIVATE)
        val token = sharedPref.getString("auth_token", null)
        
        if (token != null) {
            // Fast validate session token
            showLoading(true)
            authService.validateToken("Bearer $token").enqueue(object : Callback<AuthResponse> {
                override fun onResponse(call: Call<AuthResponse>, response: Response<AuthResponse>) {
                    showLoading(false)
                    if (response.isSuccessful && response.body()?.status == "success") {
                        val user = response.body()?.user
                        if (user != null) {
                            if (user.role != "Student" && user.role != "Teacher") {
                                sharedPref.edit().remove("auth_token").apply()
                            } else {
                                navigateToDashboard(user)
                            }
                        }
                    } else {
                        // Clear invalid local token
                        sharedPref.edit().remove("auth_token").apply()
                    }
                }

                override fun onFailure(call: Call<AuthResponse>, t: Throwable) {
                    showLoading(false)
                    // If backend is offline, do not block app but clear loading state
                }
            })
        }
    }

    private fun handleLogin() {
        errorText.visibility = View.GONE
        val email = emailInput.text.toString().trim()
        val password = passwordInput.text.toString()

        // Validation Checks
        if (email.isEmpty() || password.isEmpty()) {
            showError("Please fill out both email and password fields.")
            return
        }

        // Domain Security Filter
        if (!android.util.Patterns.EMAIL_ADDRESS.matcher(email).matches()) {
            showError("Enter your institutional email address.")
            return
        }

        showLoading(true)
        val request = LoginRequest(email, password)

        val directory = ApiClient.campusDirectory(this)
        val login = if (directory == null) authService.login(request)
            else ApiClient.create(directory, followRedirects = false).mobileLogin(request)
        authenticate(login, directory)
    }

    private fun authenticate(request: Call<AuthResponse>, directory: String? = null) {
        request.enqueue(object : Callback<AuthResponse> {
            override fun onResponse(call: Call<AuthResponse>, response: Response<AuthResponse>) {
                if (isFinishing || isDestroyed) return
                showLoading(false)
                val body = response.body()
                
                if (response.isSuccessful && body?.status == "success") {
                    // Persist JWT Token
                    val token = body.session?.token
                    val user = body.user
                    if (token != null && user != null) {
                        if (user.role != "Student" && user.role != "Teacher") {
                            showError("Access Denied: ${user.role} accounts must use the EvacSense Web Dashboard.")
                            return
                        }
                        if (directory != null && ServerAddress.campusUrl(directory, body.campusId) == null) {
                            showError("EvacSense could not open your university workspace. Try signing in again.")
                            return
                        }
                        saveSession(token, user, if (directory == null) null else body.campusId)
                        navigateToDashboard(user)
                    }
                } else {
                    val errMsg = response.errorBody()?.string()?.let { json ->
                        runCatching { JsonParser.parseString(json).asJsonObject.get("message")?.asString }.getOrNull()
                    } ?: body?.message ?: "Invalid institutional credentials."
                    showError(errMsg)
                }
            }

            override fun onFailure(call: Call<AuthResponse>, t: Throwable) {
                if (isFinishing || isDestroyed) return
                showLoading(false)
                showError("Cannot reach the campus server. Check Connection settings and try again.")
            }
        })
    }



    private fun handleAccountRecovery() {
        val email = emailInput.text.toString().trim()
        if (email.isEmpty()) {
            Toast.makeText(this, "Enter your email in the email field first.", Toast.LENGTH_LONG).show()
            return
        }

        if (!android.util.Patterns.EMAIL_ADDRESS.matcher(email).matches()) {
            Toast.makeText(this, "Enter your institutional email address.", Toast.LENGTH_LONG).show()
            return
        }

        showLoading(true)
        authService.recoverAccount(RecoveryRequest(email)).enqueue(object : Callback<AuthResponse> {
            override fun onResponse(call: Call<AuthResponse>, response: Response<AuthResponse>) {
                showLoading(false)
                if (response.isSuccessful && response.body()?.status == "success") {
                    Toast.makeText(this@LoginActivity, "Simulated recovery link sent. Check your inbox.", Toast.LENGTH_LONG).show()
                } else {
                    Toast.makeText(this@LoginActivity, "Email recovery failed. Account not found.", Toast.LENGTH_LONG).show()
                }
            }

            override fun onFailure(call: Call<AuthResponse>, t: Throwable) {
                showLoading(false)
                Toast.makeText(this@LoginActivity, "Recovery request failed.", Toast.LENGTH_LONG).show()
            }
        })
    }

    private fun saveSession(token: String, user: User, campusId: String? = null) {
        val sharedPref = getSharedPreferences("evacsense_prefs", Context.MODE_PRIVATE)
        sharedPref.edit().apply {
            putString("auth_token", token)
            putString("session_campus_id", campusId)
            putString("user_id", user.id)
            putString("user_name", user.name)
            putString("user_email", user.email)
            putString("user_role", user.role)
            putString("user_dept", user.department)
            putBoolean("has_photo", user.hasPhoto ?: false)
            apply()
        }
    }

    private fun navigateToDashboard(user: User) {
        val intent = if (user.role == "Teacher") {
            Intent(this, TeacherDashboardActivity::class.java)
        } else {
            Intent(this, DashboardActivity::class.java)
        }.apply {
            putExtra("USER_NAME", user.name)
            putExtra("USER_ROLE", user.role)
            putExtra("USER_EMAIL", user.email)
        }
        startActivity(intent)
        finish()
    }

    private fun showError(message: String) {
        errorText.text = message
        errorText.visibility = View.VISIBLE
    }

    private fun showLoading(isLoading: Boolean) {
        loadingProgress.visibility = if (isLoading) View.VISIBLE else View.GONE
        loginButton.isEnabled = !isLoading
        googleButton.isEnabled = !isLoading
    }



    override fun onDestroy() {
        credentialRequest?.cancel()
        super.onDestroy()
    }
}
