# Move EvacSense to another laptop

Extract the entire ZIP to a normal folder first. Keep the folder structure intact.

## Start the web app and backend on Windows

1. Install Node.js and Java 17 or newer if they are not already installed. `node --version` and `java -version` should work in a new terminal.
2. Double-click **START-EVACSENSE.cmd** in the extracted EvacSense folder.
3. Keep that window open, allow the backend a few seconds to start, then open **http://127.0.0.1:3000**.

This starts the included production web app and runnable backend JAR. It uses the included `backend/evacsense.sqlite` database, including the saved maps, Wi-Fi configuration, and local accounts. Maven, npm packages, and Android Studio are not required just to run the prebuilt web app and backend. Ports 3000 and 5000 must be available. Press Ctrl+C in the launcher window to stop both services.

On macOS or Linux, install the same prerequisites and run `node tools/start-local.cjs` from the extracted folder.

To test locally without OAuth, run `.\START-EVACSENSE.cmd --demo-auth`. On the shared EvacSense sign-in page, use `setup@evacsense.local` and the temporary password printed by the launcher to open the System Admin workspace. The accounts below use the same sign-in form for their supported interface and share the password `CITCCS2026!`.

| Interface | Account |
| --- | --- |
| Campus Admin | `c.lim@cit.edu` |
| Drill Coordinator | `a.cruz@cit.edu` |
| Android student | `m.santos@student.cit.edu` |
| Android teacher | `j.reyes@cit.edu` |

The database snapshot preserves existing account passwords if you changed them. The launcher generates a new session signing key when it starts; sign in again after restarting it.

## Onboard another university

1. Set `EVACSENSE_GOOGLE_CLIENT_ID` to the Google web OAuth client ID and `EVACSENSE_SETUP_ADMINS` to the comma-separated Google emails allowed into the setup team. Register the web origin on that OAuth client. Register the Android package and its signing certificate with the same Google project for mobile sign-in. Start the launcher and sign in on the EvacSense homepage with an approved setup-team Google account. [Google web setup](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid) · [Android credential setup](https://developer.android.com/identity/sign-in/credential-manager-siwg-implementation)
2. Use **Enroll campus** to create a workspace and enroll its first **Admin**. Enter exact approved Google Workspace domains, including separate student or Workspace hosted domains where relevant. The setup team can add **Admin**, **Drill Coordinator**, **Teacher**, and **Student** accounts under **Enroll accounts**. Each account signs in with its enrolled institutional email. The existing CIT campus defaults to `cit.edu,student.cit.edu`. The deployment can set `EVACSENSE_CAMPUS_DOMAINS` to the approved list for its main campus.
3. The campus Admin submits a PDF or floor image in **Floor plan submissions**. In **All campuses**, open that campus and select **Submitted plans → Generate 3D map**. Select the PDF page for each floor or upload an image. Use matching alignment and scale on each floor.
4. Suggest enclosed spaces or trace two opposite corners for each room, corridor, stair landing, and assembly destination. Mark every room's evacuation doorway, connect walkable neighbors, and pair stair landings between floors. Inspect the 3D preview and publish. Verify the routes against the physical plan.
5. In **Map configuration**, open **Edit map → Wi-Fi positioning** to assign radios. Campus Admins and Drill Coordinators manage drills and temporary blockages from the campus portal.

Each campus database persists under `campus-data` on the launcher computer. Back up that directory separately. The portable transfer archive does not include managed campus data. The launcher provides local web access and optional private-network Android access. A public deployment requires an HTTPS hosting setup.

## Present room tracking with two Wi-Fi routers

1. Put the routers in two mapped rooms or demo zones on the same floor. Connect the presentation laptop and Android phone to the same private demo network. The second router can operate in access-point mode on that network. The phone can stay connected to the primary network while it scans both radios.
2. Find a broadcast BSSID for each router. Use the same band on both routers if possible. Get the addresses from the router's wireless settings or run `netsh wlan show networks mode=bssid` on Wi-Fi in an elevated Windows Command Prompt. Match the listed BSSID to each router's network name and band.
3. Stop the existing launcher and run `.\START-EVACSENSE.cmd --lan` from the EvacSense folder in PowerShell. Open the website on the laptop at `http://127.0.0.1:3000/`. The launcher prints the phone API address for each adapter. Use the address for the laptop's demo network and allow inbound TCP 5000 on the private network if Windows Firewall blocks it.
4. Sign in with the System Admin account. Under **Building map → Edit map**, use **Spaces & geometry** to save the two rooms. Use **Route connection** to link each room through its actual doorway and walkway to a mapped assembly area. Select a room on the map and choose **Add pathway** to start with that room selected.
5. Open **Edit map → Wi-Fi positioning** and select **Two-router room demo**. Save the first router with a unique radio code, its BSSID, and its room. Select **Add a radio** and repeat for the second room. The editor shows how many rooms on that floor have demo radios.
6. Install the included APK on a physical Android phone. In **Connection settings**, enter the printed API address, use **Test connection**, and save it. Sign in with an enrolled institutional Google account, turn on Wi-Fi and location services, and grant precise location. Have the campus Admin or Drill Coordinator start a drill, then keep the phone's navigation screen open. Local password demos use `--demo-auth` with the emulator.
7. Stand near router A until a fresh scan arrives, then walk to router B and wait again. Watch **Live occupancy → People to account for** for the student's last recorded room and time. The app requests scans about every 35 seconds. Allow additional time if Android throttles scans.

The phone must hear both registered routers. The stronger signal must be at least −70 dBm and lead by at least 8 dB. If the room fails to switch, check both BSSIDs and rehearse at spots near each router where the other radio is still visible. The blue marker represents the estimated room's center. Use consenting demo participants and demo accounts on the private network. Conclude the drill and stop the LAN launcher when finished.

- [Windows Wi-Fi diagnostics](https://learn.microsoft.com/en-us/troubleshoot/windows-client/networking/wireless-network-connectivity-issues-troubleshooting)
- [Android Wi-Fi scan permissions and timing](https://developer.android.com/develop/connectivity/wifi/wifi-scan)

## Start the Android app on the other laptop

1. Install Android Studio, Android Emulator, and an Android system image through SDK Manager.
2. Create an Android virtual device through Device Manager. You may name it **EvacSense_PC**. The virtual device is created on the new laptop; the old laptop's emulator disk and Windows-specific SDK paths are not transferred.
3. Start **START-EVACSENSE.cmd** for the backend, then double-click **START-MOBILE.cmd**. It installs the included **EvacSense-Mobile.apk** and opens **EvacSense Campus** alongside the earlier Preview app.
4. If several virtual devices exist, use `START-MOBILE.cmd -AvdName YOUR_DEVICE_NAME` from a terminal. If several emulators are running, specify `-Serial emulator-5554` using the intended emulator's serial.
5. In the Android app's **Connection settings**, use **http://10.0.2.2:5000/** for an emulator on that laptop.

For a physical Android phone, copy and install **EvacSense-Mobile.apk**. Enter the backend laptop's LAN address in Connection settings. Both devices must be on the same network, and the backend must be deliberately configured to listen on its LAN interface with the required firewall access. The supplied local launcher listens only on that laptop.

Automatic indoor routing requires the building's real Wi-Fi radios to be registered under **Edit map → Wi-Fi positioning** and location permission enabled on the phone. A PC emulator cannot detect the physical campus radios. It waits for a valid indoor position rather than inventing one.

## Edit or rebuild the source

- Web source: `frontend/src`. Run `npm ci` and `npm run build` in `frontend`. The launcher serves the built app and its API on the same origin so the setup portal can open each campus workspace.
- Backend source: `backend/src`. Install Maven and run `mvn test` or `mvn package` in `backend`. The transfer configuration defaults to local SQLite; optional cloud database credentials must be supplied separately.
- Android source: `mobile_android`. Install SDK platform 34 and build tools. After `npm ci` in `frontend`, run `gradlew.bat assembleDebug testDebugUnitTest lintDebug` in `mobile_android`. The Gradle wrapper is included and downloads Gradle when necessary. The shared map renderer bundles automatically.
- Android configuration and positioning details: `mobile_android/README.md`.
- Original project documents: the root `.docx` files and extracted Markdown documents.

## Included and omitted

Included: full application source, source tests, package lockfile, Gradle wrapper, current Android APK, prebuilt web app, runnable backend JAR, consistent local SQLite snapshot, original project documentation, and portable launchers.

Regenerable dependencies and machine-specific state are omitted: `node_modules`, Maven/Gradle caches, Android SDK/system images and virtual-device disks, `.review`, logs, IDE files, and temporary Office lock files. These are not needed in a source transfer. Installers and dependency downloads require an internet connection.

External database credentials and active `.env` secrets are not included. The packaged backend configuration and the same configuration inside the JAR are reset to environment-based settings. Public Firebase client configuration remains in the source. The database contains your local application data, so keep this transfer ZIP private.

`TRANSFER-MANIFEST.json` records each included file's SHA-256 checksum. The ZIP is checked for corruption before delivery.
