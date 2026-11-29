# EvacSense Android

The Android shell handles sign-in, presence, photos, check-in, and alerts. Its bundled building map uses the same React renderer, saved room geometry, walking-path engine, and evacuation palette as the web application. It does not open a remote web dashboard or pass authentication tokens to JavaScript.

## Connect to a backend

The [signed Android release](https://evacsense.com/downloads/evacsense-android.apk) uses your campus-issued email and password to find your enrolled university. The app keeps maps and check-ins on the campus you signed in to. If an administrator gives you a specific HTTPS campus address, enter it in **Connection settings**. Use **Use automatic campus selection** to restore email-based sign-in.

Open **Connection settings** from sign-in or the dashboard. Enter the backend root address, use **Test connection**, then save. Changing servers clears the previous account session; signing out preserves the server address. Discovery never silently replaces the selected server.

The packaged `EvacSense-Mobile.apk` test build starts with the [CIT University campus URL](https://evacsense.com/campus/cit-university/). Change the campus URL in **Connection settings**.

- Android emulator on this PC: `http://10.0.2.2:5000/` (default).
- Physical Android phone: use the backend computer's LAN address, for example `http://192.168.1.20:5000/`, on the same Wi-Fi. The backend must listen on its LAN interface and the firewall must permit that port.
- Hosted server: enter its HTTPS root URL.

Override the build default with the `EVACSENSE_API_URL` environment variable or Gradle property:

```powershell
.\gradlew.bat assembleDebug -PEVACSENSE_API_URL=https://your-campus.example/
```

Saved connection settings take precedence over the build default. Debug builds accept HTTP for the local demo. Release builds require the campus HTTPS API address at build time and use HTTPS in Connection settings. See [deployment and signing](../DEPLOYMENT.md#android-release).

## Build and test

Install JDK 17 or a compatible newer JDK, Android SDK platform 34/build tools, Node.js, and frontend dependencies (`npm ci` in `frontend`). Set `ANDROID_HOME` or a local `sdk.dir` in `local.properties`.

```powershell
.\gradlew.bat assembleDebug testDebugUnitTest lintDebug
```

Gradle bundles the shared renderer automatically when its sources change. You can also run `npm run build:android-map` in `frontend`. The APK is `app/build/outputs/apk/debug/app-debug.apk`.

This debug build installs as **EvacSense Campus** (`com.evacsense.auth.campus`) alongside the old Preview app. Enter your campus server again in Connection settings. Release builds retain `com.evacsense.auth` and must use the original release signing key for in-place updates.

## Navigation behavior

Rooms, floors, buildings, exits, links, blockages, and doorways are loaded from the selected backend. Students do not choose a starting room or advance directions manually. With precise location permission, Wi-Fi, and location services enabled, the foreground app observes fresh Wi-Fi scans. The backend estimates the student's plan position from registered radios and automatically routes from the detected room, hallway, or stairs. A blue position marker and green walking route follow that estimate; directions and floor selection update when a new fix arrives. An active drill opens guidance automatically.

Assembly arrival uses a recent Wi-Fi estimate in a mapped assembly area. Campuses with CompreFace enabled prompt students to enroll a face photo when they first sign in. **Self check-in** opens the camera at the checkpoint and marks the student safe after a match. **Peer check-in** uses a classmate’s ID and photo to send a pending report for a marshal to verify. Students can still check in with a marshal in person when they need help. During a drill, **Request assistance** sends the coordinator the estimated room and floor or checkpoint, using a fresh scan when possible.

Fresh scans are requested every 35 seconds, and scans completed by Android are also observed. Observations older than 45 seconds and duplicate cached scans are discarded. Campus coordinate positioning requires at least three noncollinear anchors and a clear floor/building match. The optional [two-router room demo](../DEPLOYMENT.md#demonstrate-room-tracking-with-two-routers) uses two room assignments and compares their live signal strengths. Signal or network loss pauses guidance.

## Configure real indoor positioning

In the campus web dashboard, open **Floor Wi-Fi** as Campus Admin or System Admin. Select the building and floor and enter the BSSID from Android’s **Connection settings → Read connected router**. Pick a room or click the router’s location on the plan, then save. The mobile map uses the connected campus router to estimate the floor and nearest room. Nearby registered scans still provide an estimate when the connected network lacks an assignment.

Administrators can also use authenticated `GET /api/nav/access-points` and `PUT /api/nav/access-points/{id}`. Students and teachers use `POST /api/nav/locate` with actual Wi-Fi observations; the server returns the detected position and route together, without a student-supplied origin. During a drill, successful detection updates the occupancy record.

The PC emulator cannot observe the physical campus radios or validate walking accuracy. It shows the waiting state until genuine mapped signals are available. Automated tests cover movement between detected rooms/floors, route changes, blocked paths, and stale-signal handling using isolated test measurements. The backend's saved floor plan and doorway positions still require on-site verification.
