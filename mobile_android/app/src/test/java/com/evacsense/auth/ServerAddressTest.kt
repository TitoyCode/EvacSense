package com.evacsense.auth

import org.junit.Assert.assertEquals
import org.junit.Test

class ServerAddressTest {
    @Test fun normalizesEmulatorAndCampusAddresses() {
        assertEquals("http://10.0.2.2:5000/", ServerAddress.normalize(" http://10.0.2.2:5000 "))
        assertEquals("https://campus.example/api/", ServerAddress.normalize("https://campus.example/api/"))
    }
    @Test fun rejectsAddressesThatCouldLeakCredentialsOrTargetAnotherScheme() {
        listOf("campus.example", "file:///etc/passwd", "https://user:password@campus.example", "https://campus.example?token=secret", "https://campus.example/#fragment", "http://localhost:99999").forEach { value ->
            try { ServerAddress.normalize(value); throw AssertionError("Accepted invalid address: $value") }
            catch (_: IllegalArgumentException) { }
        }
    }
}
