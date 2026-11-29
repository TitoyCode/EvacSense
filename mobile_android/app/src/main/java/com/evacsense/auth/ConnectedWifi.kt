package com.evacsense.auth

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.location.LocationManager
import android.net.wifi.SupplicantState
import android.net.wifi.WifiManager
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat

internal object ConnectedWifi {
    fun hasPermission(context: Context) = ContextCompat.checkSelfPermission(
        context, Manifest.permission.ACCESS_FINE_LOCATION
    ) == PackageManager.PERMISSION_GRANTED

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    fun read(context: Context): WifiScan? {
        if (!hasPermission(context)) return null
        val location = context.getSystemService(LocationManager::class.java) ?: return null
        if (!LocationManagerCompat.isLocationEnabled(location)) return null
        val wifi = context.applicationContext.getSystemService(WifiManager::class.java) ?: return null
        if (!wifi.isWifiEnabled) return null
        val info = try { wifi.connectionInfo } catch (_: SecurityException) { return null }
        if (info?.supplicantState != SupplicantState.COMPLETED || info.rssi !in -85..-20) return null
        val bssid = info.bssid?.lowercase()?.takeUnless { it == "02:00:00:00:00:00" || it == "00:00:00:00:00:00" }
            ?: return null
        return WifiScan(bssid, info.rssi)
    }
}
