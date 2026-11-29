package com.evacsense.auth

import android.content.Context
import okhttp3.OkHttpClient
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import java.util.concurrent.TimeUnit

object ApiClient {
    private var service: AuthService? = null
    private var currentUrl: String? = null

    fun defaultUrl(): String = ServerAddress.normalize(BuildConfig.API_BASE_URL)

    fun connectionUrl(context: Context): String {
        val saved = context.getSharedPreferences("evacsense_prefs", Context.MODE_PRIVATE).getString("server_url", null)
        return saved?.let { runCatching { ServerAddress.normalize(it) }.getOrNull() } ?: defaultUrl()
    }

    fun campusDirectory(context: Context): String? =
        defaultUrl().takeIf { BuildConfig.AUTOMATIC_CAMPUS && it == connectionUrl(context) }

    fun baseUrl(context: Context): String {
        val prefs = context.getSharedPreferences("evacsense_prefs", Context.MODE_PRIVATE)
        val campusId = prefs.getString("session_campus_id", null)
        if (prefs.getString("auth_token", null) != null && campusId != null) {
            campusDirectory(context)?.let { ServerAddress.campusUrl(it, campusId) }?.let { return it }
        }
        return connectionUrl(context)
    }
    fun create(url: String, followRedirects: Boolean = true): AuthService = Retrofit.Builder()
        .baseUrl(ServerAddress.normalize(url))
        .client(OkHttpClient.Builder().followSslRedirects(false).followRedirects(followRedirects)
            .connectTimeout(8, TimeUnit.SECONDS).readTimeout(15, TimeUnit.SECONDS).build())
        .addConverterFactory(GsonConverterFactory.create()).build().create(AuthService::class.java)
    fun getService(context: Context): AuthService {
        val url = baseUrl(context)
        if (service == null || currentUrl != url) { service = create(url); currentUrl = url }
        return service!!
    }
    fun reset() { service = null; currentUrl = null }
    fun clearSession(context: Context) {
        val prefs = context.getSharedPreferences("evacsense_prefs", Context.MODE_PRIVATE)
        val server = prefs.getString("server_url", null)
        prefs.edit().clear().apply { if (server != null) putString("server_url", server) }.apply()
        reset()
    }
}
