package com.evacsense.auth

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class ServerAddressTest {
    @Test fun campusRoutingKeepsTheConfiguredHttpsHost() {
        assertEquals("https://evacsense.example/campus/sample-university/",
            ServerAddress.campusUrl("https://evacsense.example", "sample-university"))
        listOf(null, "//another.example", "../setup", "sample?campus=other", "sample%2fother").forEach { campusId ->
            assertEquals(null, ServerAddress.campusUrl("https://evacsense.example/", campusId))
        }
    }
    @Test fun normalizesEmulatorAndCampusAddresses() {
        assertEquals("http://10.0.2.2:5000/", ServerAddress.normalize(" http://10.0.2.2:5000 ", allowHttp = true))
        assertThrows(IllegalArgumentException::class.java) {
            ServerAddress.normalize("http://10.0.2.2:5000/", allowHttp = false)
        }
        assertEquals("https://campus.example/api/", ServerAddress.normalize("https://campus.example/api/"))
    }
    @Test fun rejectsAddressesThatCouldLeakCredentialsOrTargetAnotherScheme() {
        listOf("campus.example", "file:///etc/passwd", "https://user:password@campus.example", "https://campus.example?token=secret", "https://campus.example/#fragment", "http://localhost:99999").forEach { value ->
            try { ServerAddress.normalize(value); throw AssertionError("Accepted invalid address: $value") }
            catch (_: IllegalArgumentException) { }
        }
    }
}
