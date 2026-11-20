# EvacSense Android

The Android shell handles sign-in, presence, photos, check-in, and alerts. Its bundled building map uses the same React renderer, saved room geometry, walking-path engine, and evacuation palette as the web application. It does not open a remote web dashboard or pass authentication tokens to JavaScript.

## Connect to a backend

Open **Connection settings** from sign-in or the dashboard. Enter the backend root address, use **Test connection**, then save. Changing servers clears the previous account session; signing out preserves the server address. Discovery never silently replaces the selected server.

The packaged `EvacSense-Mobile.apk` test build starts with the [CIT University campus URL](https://evacsense-web.vercel.app/campus/cit-university/). Choose another campus in **Connection settings**.

- Android emulator on this PC: `http://10.0.2.2:5000/` (default).
- Physical Android phone: use the backend computer's LAN address, for example `http://192.168.1.20:5000/`, on the same Wi-Fi. The backend must listen on its LAN interface and the firewall must permit that port.
- Hosted server: enter its HTTPS root URL.

Override the build default with the `EVACSENSE_API_URL` environment variable or Gradle property:

```powershell
.\gradlew.bat assembleDebug -PEVACSENSE_API_URL=https://your-campus.example/
```

Saved connection settings take precedence over the build default. Debug builds accept HTTP for the local demo. Release builds require the campus HTTPS API address at build time and use HTTPS in Connection settings. See [deployment and signing](../DEPLOYMENT.md#3-build-android).

## Build and test

Install JDK 17 or a compatible newer JDK, Android SDK platform 34/build tools, Node.js, and frontend dependencies (`npm ci` in `frontend`). Set `ANDROID_HOME` or a local `sdk.dir` in `local.properties`.

```powershell
.\gradlew.bat assembleDebug testDebugUnitTest lintDebug
```

Gradle bundles the shared renderer automatically when its sources change. You can also run `npm run build:android-map` in `frontend`. The APK is `app/build/outputs/apk/debug/app-debug.apk`.

This debug build installs as **EvacSense Campus** (`com.evacsense.auth.campus`) alongside the old Preview app. Enter your campus server again in Connection settings. Release builds retain `com.evacsense.auth` and must use the original release signing key for in-place updates.

## Navigation behavior

Rooms, floors, buildings, exits, links, blockages, and doorways are loaded from the selected backend. Students do not choose a starting room or advance directions manually. With precise location permission, Wi-Fi, and location services enabled, the foreground app observes fresh Wi-Fi scans. The backend estimates the student's plan position from registered radios and automatically routes from the detected room, hallway, or stairs. A blue position marker and green walking route follow that estimate; directions and floor selection update when a new fix arrives. An active drill opens guidance automatically.

Assembly arrival uses a recent Wi-Fi estimate in a mapped assembly area. If the campus enables optional photo verification, students may enroll or remove a photo from their Android dashboard. An assembly photo match is visible to the marshal, who confirms arrival from the web dashboard. The app displays an assistance request as delivered once the server acknowledges it.

Fresh scans are requested every 35 seconds, and scans completed by Android are also observed. Observations older than 45 seconds and duplicate cached scans are discarded. Campus coordinate positioning requires at least three noncollinear anchors and a clear floor/building match. The optional [two-router room demo](../DEPLOYMENT.md#demonstrate-room-tracking-with-two-routers) uses two room assignments and compares their live signal strengths. Signal or network loss pauses guidance.

## Configure real indoor positioning

In the web dashboard, open **Edit map → Wi-Fi positioning**. Register each installed radio's BSSID, building, floor, and coordinates in the same coordinate system as the floor plan. At least three visible radios in different, noncollinear positions are needed on the detected floor. Test the RSSI estimates in the actual building; weighted signal strength is an approximation and cannot guarantee doorway or room accuracy. Seed access-point IDs are examples, not a surveyed installation.

Administrators can also use authenticated `GET /api/nav/access-points` and `PUT /api/nav/access-points/{id}`. Students and teachers use `POST /api/nav/locate` with actual Wi-Fi observations; the server returns the detected position and route together, without a student-supplied origin. During a drill, successful detection updates the occupancy record.

The PC emulator cannot observe the physical campus radios or validate walking accuracy. It shows the waiting state until genuine mapped signals are available. Automated tests cover movement between detected rooms/floors, route changes, blocked paths, and stale-signal handling using isolated test measurements. The backend's saved floor plan and doorway positions still require on-site verification.
