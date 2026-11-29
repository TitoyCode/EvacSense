# Deploy EvacSense to Vercel and Supabase

Vercel serves the React application and runs the API function at the same HTTPS origin. Supabase Postgres stores the campus workspaces, account approvals, floor plans, maps, and drill records. Android connects to the Vercel URL for its campus. The portable Java launcher is used for local testing.

## Supabase

1. Create or select a dedicated EvacSense project. Apply [the database schema](database/evacsense.sql), [the class and checkpoint migration](supabase/migrations/20261120114013_campus_drill_checkpoint_verification.sql), [the registration and section migration](supabase/migrations/20261120194115_campus_registration_sections_and_peer_reports.sql), and [the runtime permissions](database/runtime-access.sql), in that order. For an existing project, apply the outstanding migrations before deploying the updated web application. Keep the private `evac` schema out of the Data API's exposed schemas.
2. Create a dedicated PostgreSQL login for Vercel and grant it membership in `evacsense_runtime`. Use an inheriting login so it receives the runtime permissions automatically. Keep the login's password in Vercel's server-side environment variables. Campus membership and roles are checked by the API before each protected operation.
3. Open **Connect** and copy the transaction pooler connection string. Replace the `postgres` part of the username with the runtime login name and keep the `.<project-ref>` suffix. Percent-encode reserved characters when substituting the password into the URL. [Supabase connection modes](https://supabase.com/docs/guides/database/connecting-to-postgres)

## Vercel

Link the `frontend` directory to the EvacSense project. The checked-in Vercel config serves React routes and rewrites web and Android API requests to a same-origin Vercel function.

Set these values in the Preview environment first, then in Production before promotion.

| Variable | Value |
| --- | --- |
| `EVACSENSE_DATABASE_URL` | The Supabase PostgreSQL transaction pooler URL with its database login and password. |
| `EVACSENSE_DATABASE_CA` | The trusted Supabase CA certificate in PEM format if needed by the runtime. TLS certificate verification is enabled. |
| `EVACSENSE_SESSION_KEY` | A generated signing secret of at least 32 bytes. Keep it stable across function instances. |
| `EVACSENSE_MFA_KEY` | 32 random bytes encoded as Base64URL. Store it as a sensitive server variable and retain a protected backup for existing authenticator enrollments. |
| `EVACSENSE_GOOGLE_CLIENT_ID` | Google web OAuth client ID. Register each stable Vercel origin with this client. |
| `EVACSENSE_SETUP_ADMINS` | Comma-separated Google emails approved to administer the EvacSense platform. |
| `EVACSENSE_ADDITIONAL_SETUP_ADMINS` | Optional comma-separated System Admin emails added to the primary allowlist. |
| `REACT_APP_ANDROID_DOWNLOAD_URL` | Optional HTTPS URL for the signed APK or distribution page. |
| `COMPREFACE_API_URL` | Base HTTPS URL of the separately hosted CompreFace service that Vercel can reach. |
| `COMPREFACE_API_KEY` | Server-only API key for a CompreFace **Face Verification** service. |
| `COMPREFACE_MIN_SIMILARITY` | Minimum accepted verification score in `(0, 1]`. The default is `0.8`. Verify it using the installed model and campus test photos before enabling the feature. |
| `EVACSENSE_FACE_CAMPUSES` | Comma-separated workspace IDs requiring selfie verification for student self-check-in at campus checkpoints. Enable only after the provider and encryption key are ready. |
| `EVACSENSE_FACE_PHOTO_KEY` | Separate 32-byte random Base64URL key for encrypted enrollment photos. Retain a protected backup when enabling photo check-in. |

Redeploy after saving the values. Check `/api/health` before testing sign-in. Vercel is the only public application origin. [Vercel environment variables](https://vercel.com/docs/environment-variables) · [Google web client setup](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid)

## Account sequence

1. **System Admin.** Add the setup-team Google account to `EVACSENSE_SETUP_ADMINS`. The user signs in with Google, adds a time-based account in their authenticator app on the first sign-in, and saves their one-time recovery codes. Later sign-ins require an authenticator code or an unused recovery code before opening **All campuses**.
2. **Campus Admin.** The System Admin enrolls the first campus administrator with an approved institutional email. Share the issued password privately and give the administrator the **Campus sign-in** link. For an existing campus, open **Manage setup → People & access** to add an Admin.
3. **Student, Teacher, and Drill Coordinator.** Add accounts from **People & access**. Both admin roles can view the campus roster, assign campus roles within their scope, and issue passwords or remove a person. System Admins also manage Campus Admin accounts. Removal ends the person's sessions and removes their enrollment photo. Drill records remain available. Re-enroll the same person with their original campus ID and email to issue a fresh password.
4. **Android.** Sign in with the institutional email and issued password. The hosted Android release selects the campus from the approved domain and enrolled account. If the same email has active accounts at multiple campuses, enter the intended campus’s HTTPS address in **Connection settings** before signing in.

Campus users can change their own password from **Account** on the web. Teachers and students can also use **Change password** on the Android dashboard. A password change ends other sessions and keeps the current device signed in.

## Class lists and checkpoints

1. In **Class & checkpoint** on the web or **Class and checkpoint** in the teacher’s Android app, upload a CSV with campus student IDs in the first column. A new upload replaces that teacher’s class list.
2. During a drill, choose the assembly point where you are working. Review **My class** first. The **Other students** list includes students with fresh campus Wi-Fi readings at that point and students already verified there. Use a campus ID to look up a student who arrives in person.
3. Select **Verify in person** only after identifying the student at your checkpoint. When the class teacher sees the checkpoint record, they can select **Mark safe**. Both teacher views refresh every five seconds while open. The verification records the point, verifier, and time for the drill.
4. In a workspace with a campus overview, a Campus Admin can select **Edit checkpoints** on the campus map. Choose a new or existing checkpoint, click an open area to place the pin, select the buildings it serves, and save. The checkpoint is available for teacher verification and student peer reports. The campus roads and walkways are schematic.
5. Route previews guide participants to the saved indoor exit approach. **Show checkpoint on campus map** opens the selected checkpoint in green. To add a green outdoor guide, open **Edit checkpoints → Outdoor guide**, choose the starting building, then mark the outdoor exit and each turn along the approved walkway. Save the checkpoint to publish the guide.
6. To enable Wi-Fi arrival, install a router at the checkpoint and save its BSSID under **Edit checkpoints → Checkpoint Wi-Fi**. Start a drill and use an Android phone with Wi-Fi, location services, precise location permission, and internet access. Check the signal both at the point and in nearby areas, then adjust the minimum signal to suit the site. A qualifying scan unlocks **Request check-in**. Staff confirm the request before the participant is marked safe.

## Campus registration and drill sections

1. In the campus **People & access** page, select **Authorize ID** and enter the institutional email, campus-issued ID, and Student or Teacher role. The applicant can then select **Request campus access** on the campus sign-in page or the Android sign-in screen, enter their name, ID, email, role, and password, and submit their request. Use the exact campus ID format `##-####-###`, such as `12-3456-789`.
2. Verify the request against the campus roster and use **Approve** or **Reject**. **Deactivate** ends existing sessions. **Activate** restores an approved account with its existing password.
3. In the teacher dashboard, open **Sections** and create a section with its grade or year and student IDs. Start a drill after saving the sections. The drill saves the roster for historical reports and CSV export.
4. During the drill, students can report classmates they see at a mapped assembly point. The report appears as **Pending** on student and teacher views. The checkpoint teacher confirms the student in person before the class teacher marks them **Verified safe**. Campus marshals can also record a confirmed arrival from the workspace.

## Android release

1. Increase `versionCode` and update `versionName` in `mobile_android/app/build.gradle`. From `mobile_android`, run `.\gradlew.bat assembleRelease testReleaseUnitTest lintRelease -PEVACSENSE_API_URL=https://evacsense.com/ -PEVACSENSE_AUTOMATIC_CAMPUS=true`.
2. Align `app/build/outputs/apk/release/app-release-unsigned.apk` with Android SDK `zipalign` and sign it using `apksigner` and the existing EvacSense Android release key. On the release PC, the encrypted keystore and Windows-protected passphrase are under `%LOCALAPPDATA%\EvacSense\AndroidSigning`. Keep both and a recoverable backup for future updates. [Android APK signing](https://developer.android.com/tools/apksigner)
3. Verify the signature with `apksigner verify --print-certs`, install the signed APK on a test device, and check the production campus connection. Place the verified APK at `frontend/public/downloads/evacsense-android.apk` before a Vercel CLI deployment. The hosted build uses it for **Download for Android** when `REACT_APP_ANDROID_DOWNLOAD_URL` is unset. Include the signed APK again when deploying from another checkout to keep the link live.

## Test before promotion

1. Verify that System Admin sign-in requires Google and the authenticator step. Check that a code cannot be reused and sign-in attempts are rate-limited. Enroll a test student, sign in with the issued password, and check that the session ends after access is removed. Check that a campus Admin cannot assign Admin access or open a second campus's records.
2. Submit a floor plan as a Campus Admin. Use the System Admin wizard to review spaces and connections, publish the 3D map, and confirm the PDF and floor images load on the correct campus. Uploaded files are transferred in chunks below Vercel's per-request limit. [Vercel Functions limits](https://vercel.com/docs/functions/limitations)
3. Register real Wi-Fi radios, start a drill, and test the Android route, live updates, and marshal check-in with physical devices. The Vercel workspace uses automatic refresh for occupancy and map data. Check that blocking a pathway updates Android routing.
4. Verify the report and CSV export, then conclude the drill. Run the same checks on another workspace to confirm isolation.

New hosted workspaces start with empty accounts and maps. The restored CIT workspace uses its saved 3D directory, routing graph, and posted B1 plans in Supabase. The local demo includes portable accounts. The Vercel workflow uses marshal-confirmed check-in.

## CompreFace check-in

1. Deploy `face_verifier` with the Vercel Container preset on the `evacsense-face` project and set its Production `PORT` to `3000`. It uses the CompreFace Core image for one-to-one verification and processes each pair in memory. Set the same `COMPREFACE_API_KEY` Production secret on `evacsense-face` and `evacsense-web`. On `evacsense-web`, set the verifier’s HTTPS URL and a separate 32-byte Base64URL encryption key for enrollment photos. An existing CompreFace **Face Verification** service can also supply the URL and API key. [CompreFace installation](https://github.com/exadel-inc/CompreFace#quick-start)
2. Verify the provider using consenting test participants before adding a workspace to `EVACSENSE_FACE_CAMPUSES`. Supabase holds the encrypted enrollment photo for the campus account. EvacSense submits a one-to-one comparison without saving the check-in selfie. [CompreFace verification API](https://github.com/exadel-inc/CompreFace/blob/master/docs/Rest-API-description.md#face-verification-service)
3. Sign in to Android as a student and enroll a face when prompted. During an active drill, go to a configured checkpoint and tap **Self check-in**. Test a matching selfie, a different face, and a photo with multiple faces. A match records the student as checked in immediately. A marshal can use **Live occupancy → Confirm in person** if a student needs help.
4. In **Peer check-in**, choose the assembly point, enter a classmate’s campus ID, and take their photo with permission. A match creates a pending report. A Campus Admin or Drill Coordinator uses **Live occupancy → Verify peer check-in** after verifying the student.

## Mobile location and check-in API

Use the campus-scoped path `/campus/<slug>/api/` and the signed-in campus user's bearer token for these requests.

- `POST nav/locate` accepts `scans`, a list of BSSIDs and signal strength as `{macAddress, rssi}` objects, and an optional `connectedWifi` reading in the same format. It returns the estimated position, any route, and any qualifying checkpoint. A known connected indoor router supplies the floor even when Android has no fresh scan results.
- `POST checkin/distress` accepts an optional `scans` list. During a drill the server sends the coordinator the room and floor or campus checkpoint. If a new scan cannot locate the user, it uses the last location from this drill and labels an older reading as last known.
- `POST auth/register-photo` accepts a JPEG as `photoBase64` and requires `consent: true`. `DELETE auth/register-photo` removes the enrolled photo.
- `POST checkin/face` accepts the signed-in student's own `studentId`, a JPEG as `photo`, and the Android app’s detected `checkpointId`. Requires a fresh qualifying Wi-Fi observation during the drill and photo verification enabled for the campus. A successful match records the check-in.
- `POST student/peers` takes the classmate’s `studentId`, `pointId`, active `drillId`, and JPEG `photo` with `consent: true`. A match creates a pending report for a marshal. The report does not store the submitted photo.

## Demonstrate location with one router per floor

1. Place one router on each test floor. Connect an Android phone to the router and use **Connection settings → Read connected router → Copy BSSID**. Allow precise location when Android prompts.
2. Sign in as Campus Admin or System Admin and open **Floor Wi-Fi**. Select a building from the **Buildings** list and choose its floor. Paste the BSSID and choose a room or click the router’s location on the floor plan. Use **Add floor** for a physical floor whose plan is pending. The app can identify that building and floor, and indoor routing starts after a routing map is published and the router is placed on it.
   To transfer a registered BSSID, select its new floor and location and choose **Move router here**. The old assignment is cleared as part of the same save.
3. On Android, keep location services, precise location permission, and internet access available. Connect to each router in turn and open the navigation map. The estimated room, floor, and route should follow the connected campus router. When Android is connected to an unregistered network, the map can still estimate a floor from registered signals it scans nearby.
4. In **Floor Wi-Fi**, choose a checkpoint from the **Evacuation points** list and save its router BSSID and minimum signal. Use **Place or move a check-in location** to manage its pin. In **Edit checkpoints**, select a placed point and confirm **Delete checkpoint** to remove its pin and release the router. Test the threshold at the point and nearby during an active drill. At a campus with CompreFace enabled, a qualifying connected or scanned signal lets students use **Self check-in**.

## Demonstrate room tracking with two routers on one floor

1. Put one router in each of two mapped rooms on the same floor. Broadcast both networks, preferably on the same Wi-Fi band with distinct network names, and note the BSSID for each selected radio. Keep the physical Android phone connected to the internet while it scans both signals.
2. Sign in as a System Admin. Go to **All campuses → Manage setup → Map configuration**, open the building, then select **Edit map → Wi-Fi positioning → Two-router room demo**. Save the BSSID and room for the first radio. Select **Add a radio** and save the second. The form confirms when both rooms on the floor have demo radios.
3. In the Android app, select the campus URL under **Connection settings**, then sign in with an enrolled test student. Enable Wi-Fi, Android location services, and precise location permission. Ask a Campus Admin or Drill Coordinator to start a presentation drill and open **Live occupancy**.
4. Keep the Android map open. Stand near the first router, then move near the second after the first room appears. Give the app at least one fresh scan at each spot. Both radios must be visible, and the stronger signal must reach −70 dBm or better with an 8 dB lead. The marker represents the estimated room center, and the drill dashboard labels the reading as a two-router demo.
5. Conclude the drill when finished. A System Admin can select each demo radio and use **Remove demo radio** to end the demonstration setup.

## Local checks

From `frontend`, run `npm ci`, `npm test -- --watchAll=false --runInBand`, and `npm run build:hosted`. Run `node --test server/serverless.test.cjs` for the API checks. Set `EVACSENSE_TEST_DATABASE_URL` only to a disposable TLS Postgres database to run the end-to-end API test, which creates test campuses.

Run `.\START-EVACSENSE.cmd --demo-auth` from the project root to use the local demo with SQLite. See [the Android build guide](mobile_android/README.md) for debug and release builds.
