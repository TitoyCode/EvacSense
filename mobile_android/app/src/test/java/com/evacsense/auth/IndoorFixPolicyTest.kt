package com.evacsense.auth
import org.junit.Assert.*
import org.junit.Test

class IndoorFixPolicyTest {
    @Test fun staleAndFutureScansCannotKeepAMarkerAlive() {
        assertTrue(IndoorFixPolicy.isFresh(100_000, 120_000))
        assertFalse(IndoorFixPolicy.isFresh(100_000, 146_000))
        assertFalse(IndoorFixPolicy.isFresh(150_000, 120_000))
        assertFalse(IndoorFixPolicy.isFresh(0, 120_000))
    }
    @Test fun duplicateCachedBatchesNeverAdvanceTheStudent() {
        assertFalse(IndoorFixPolicy.isNewBatch(100_000,100_000,120_000))
        assertTrue(IndoorFixPolicy.isNewBatch(110_000,100_000,120_000))
        assertFalse(IndoorFixPolicy.isNewBatch(110_000,100_000,160_000))
    }
}
