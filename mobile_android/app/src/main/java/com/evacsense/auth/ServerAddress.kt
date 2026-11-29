package com.evacsense.auth
import java.net.URI

object ServerAddress {
    private val campusIdPattern = Regex("[a-z0-9]+(?:-[a-z0-9]+)*")

    fun campusUrl(directory: String, campusId: String?): String? {
        if (campusId == null || campusId.length > 40 || !campusIdPattern.matches(campusId)) return null
        val origin = normalize(directory, allowHttp = false)
        return "${origin}campus/$campusId/"
    }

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
