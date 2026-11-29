package com.evacsense.auth

import android.os.Bundle
import android.view.View
import android.widget.AdapterView
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.ProgressBar
import android.widget.Spinner
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import retrofit2.Call
import retrofit2.Callback
import retrofit2.Response

class RegisterActivity : AppCompatActivity() {

    private lateinit var roleSpinner: Spinner
    private lateinit var nameInput: EditText
    private lateinit var emailInput: EditText
    private lateinit var idLabel: TextView
    private lateinit var idInput: EditText
    private lateinit var passwordInput: EditText
    private lateinit var passwordToggle: android.widget.ImageView
    private lateinit var registerButton: Button
    private lateinit var backToLoginButton: Button
    private lateinit var regProgress: ProgressBar

    private lateinit var authService: AuthService
    private val campusRegistration by lazy { intent.getBooleanExtra(CAMPUS_REGISTRATION, false) }
    private var isPasswordVisible = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_register)

        // Find elements
        roleSpinner = findViewById(R.id.roleSpinner)
        nameInput = findViewById(R.id.nameInput)
        emailInput = findViewById(R.id.emailInput)
        idLabel = findViewById(R.id.idLabel)
        idInput = findViewById(R.id.idInput)
        passwordInput = findViewById(R.id.passwordInput)
        passwordToggle = findViewById(R.id.passwordToggle)
        registerButton = findViewById(R.id.registerButton)
        backToLoginButton = findViewById(R.id.backToLoginButton)
        regProgress = findViewById(R.id.regProgress)

        passwordToggle.setOnClickListener {
            isPasswordVisible = !isPasswordVisible
            if (isPasswordVisible) {
                passwordInput.inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
                passwordToggle.setImageResource(android.R.drawable.ic_menu_close_clear_cancel) // simple icon for hide
            } else {
                passwordInput.inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD
                passwordToggle.setImageResource(android.R.drawable.ic_menu_view)
            }
            passwordInput.setSelection(passwordInput.text.length)
        }

        // Set up Spinner
        val roles = if (campusRegistration) listOf("Student", "Teacher") else listOf("Student", "Teacher", "Drill Coordinator")
        val adapter = ArrayAdapter(this, android.R.layout.simple_spinner_item, roles)
        adapter.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item)
        roleSpinner.adapter = adapter

        // Setup dynamic inputs based on role selection
        roleSpinner.onItemSelectedListener = object : AdapterView.OnItemSelectedListener {
            override fun onItemSelected(parent: AdapterView<*>?, view: View?, position: Int, id: Long) {
                val selectedRole = roles[position]
                if (selectedRole == "Student") {
                    idLabel.text = "Student ID Number"
                    idInput.setHint(R.string.register_campus_id)
                    emailInput.hint = "Student institutional email"
                } else {
                    idLabel.text = "Employee ID Number"
                    idInput.setHint(R.string.register_campus_id)
                    emailInput.hint = "Staff institutional email"
                }
            }

            override fun onNothingSelected(parent: AdapterView<*>?) {}
        }

        // Initialize dynamic API Service
        val directory = if (campusRegistration) ApiClient.campusDirectory(this) else null
        authService = directory?.let { ApiClient.create(it, followRedirects = false) } ?: ApiClient.getService(this)
        if (campusRegistration) {
            findViewById<TextView>(R.id.registrationHelp).visibility = View.VISIBLE
            passwordInput.setHint(R.string.password_length)
        }

        registerButton.setOnClickListener { handleRegisterSubmit() }
        backToLoginButton.setOnClickListener { finish() } // Returns to Login screen
    }

    private fun handleRegisterSubmit() {
        val selectedRole = roleSpinner.selectedItem.toString()
        val name = nameInput.text.toString().trim()
        val email = emailInput.text.toString().trim()
        val uniqueId = idInput.text.toString()
        val password = passwordInput.text.toString()

        if (name.isEmpty() || email.isEmpty() || uniqueId.isEmpty() || password.isEmpty()) {
            Toast.makeText(this, "Please fill out all registration fields.", Toast.LENGTH_LONG).show()
            return
        }

        if (!CAMPUS_ID_PATTERN.matches(uniqueId)) {
            idInput.error = getString(R.string.registration_id_format)
            return
        }

        if (!android.util.Patterns.EMAIL_ADDRESS.matcher(email).matches()) {
            Toast.makeText(this, "Enter your institutional email address.", Toast.LENGTH_LONG).show()
            return
        }

        if (campusRegistration) {
            if (password.trim().length < 12 || password.length > 128) {
                passwordInput.error = getString(R.string.password_length)
                return
            }
            showLoading(true)
            submitCampus(CampusRegistration(uniqueId, name, email, selectedRole, password))
            return
        }

        showLoading(true)

        val deviceId = "DEVICE-" + Math.floor(1000 + Math.random() * 9000).toInt()

        if (selectedRole == "Student") {
            val studentReq = StudentRegisterRequest(name, email, studentId = uniqueId, password, deviceId)
            authService.registerStudent(studentReq).enqueue(object : Callback<AuthResponse> {
                override fun onResponse(call: Call<AuthResponse>, response: Response<AuthResponse>) {
                    showLoading(false)
                    val body = response.body()
                    if (response.isSuccessful && body?.status == "success") {
                        Toast.makeText(this@RegisterActivity, body.message ?: "Registration submitted.", Toast.LENGTH_LONG).show()
                        finish()
                    } else {
                        val errorMsg = body?.message ?: "Student registration failed."
                        Toast.makeText(this@RegisterActivity, errorMsg, Toast.LENGTH_LONG).show()
                    }
                }

                override fun onFailure(call: Call<AuthResponse>, t: Throwable) {
                    showLoading(false)
                    Toast.makeText(this@RegisterActivity, "Connection error: Failed to reach server.", Toast.LENGTH_LONG).show()
                }
            })
        } else {
            val staffReq = StaffRegisterRequest(name, email, employeeId = uniqueId, password, deviceId, role = selectedRole)
            authService.registerStaff(staffReq).enqueue(object : Callback<AuthResponse> {
                override fun onResponse(call: Call<AuthResponse>, response: Response<AuthResponse>) {
                    showLoading(false)
                    val body = response.body()
                    if (response.isSuccessful && (body?.status == "success" || body?.status == "pending")) {
                        Toast.makeText(this@RegisterActivity, "Staff registration submitted! Pending admin approval.", Toast.LENGTH_LONG).show()
                        finish()
                    } else {
                        val errorMsg = body?.message ?: "Staff registration failed."
                        Toast.makeText(this@RegisterActivity, errorMsg, Toast.LENGTH_LONG).show()
                    }
                }

                override fun onFailure(call: Call<AuthResponse>, t: Throwable) {
                    showLoading(false)
                    Toast.makeText(this@RegisterActivity, "Connection error: Failed to reach server.", Toast.LENGTH_LONG).show()
                }
            })
        }
    }

    private fun submitCampus(registration: CampusRegistration) {
        authService.registerCampus(registration).enqueue(object : Callback<AuthResponse> {
            override fun onResponse(call: Call<AuthResponse>, response: Response<AuthResponse>) {
                if (isFinishing || isDestroyed) return
                showLoading(false)
                if (response.isSuccessful) {
                    androidx.appcompat.app.AlertDialog.Builder(this@RegisterActivity)
                        .setMessage(response.body()?.message ?: getString(R.string.registration_submitted))
                        .setPositiveButton(android.R.string.ok) { _, _ -> finish() }
                        .setOnCancelListener { finish() }.show()
                } else {
                    idInput.error = response.campusError(getString(R.string.registration_failed))
                }
            }

            override fun onFailure(call: Call<AuthResponse>, error: Throwable) {
                if (isFinishing || isDestroyed) return
                showLoading(false)
                Toast.makeText(this@RegisterActivity, R.string.registration_failed, Toast.LENGTH_LONG).show()
            }
        })
    }

    private fun showLoading(isLoading: Boolean) {
        regProgress.visibility = if (isLoading) View.VISIBLE else View.GONE
        registerButton.isEnabled = !isLoading
        backToLoginButton.isEnabled = !isLoading
    }

    companion object {
        const val CAMPUS_REGISTRATION = "CAMPUS_REGISTRATION"
        private val CAMPUS_ID_PATTERN = Regex("[0-9]{2}-[0-9]{4}-[0-9]{3}")
    }
}


