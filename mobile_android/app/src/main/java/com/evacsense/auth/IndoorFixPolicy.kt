package com.evacsense.auth

/** Scan timestamps use elapsed time since boot, never the wall clock. */
object IndoorFixPolicy {
    const val MAX_AGE_MS = 45_000L
    const val SCAN_INTERVAL_MS = 35_000L
    fun isFresh(measuredAtMs: Long, nowMs: Long) = measuredAtMs > 0 && nowMs >= measuredAtMs && nowMs - measuredAtMs <= MAX_AGE_MS
    fun isNewBatch(measuredAtMs: Long, previousMs: Long, nowMs: Long) = measuredAtMs > previousMs && isFresh(measuredAtMs, nowMs)
}
