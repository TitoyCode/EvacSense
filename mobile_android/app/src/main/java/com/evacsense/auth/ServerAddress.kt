package com.evacsense.auth
import java.net.URI

object ServerAddress {
    fun normalize(value: String, allowHttp: Boolean = BuildConfig.DEBUG): String {
        val uri = try { URI(value.trim()) } catch (_: Exception) { throw IllegalArgumentException("Enter a valid server address.") }
        require((uri.scheme == "https" || (allowHttp && uri.scheme == "http")) && !uri.host.isNullOrBlank()) {
            if (allowHttp) "Use an http:// or https:// server address." else "Use your campus HTTPS server address."
        }
        require(uri.rawUserInfo == null && uri.rawQuery == null && uri.rawFragment == null) { "Use a server address without credentials, query, or fragment." }
        require(uri.port == -1 || uri.port in 1..65535) { "Enter a valid server port." }
        return uri.toString().trimEnd('/') + "/"
    }
}
