# Deploy EvacSense to Vercel and Supabase

Vercel serves the React application and runs the API function at the same HTTPS origin. Supabase Postgres stores the campus workspaces, account approvals, floor plans, maps, and drill records. Android connects to the Vercel URL for its campus. The portable Java launcher is used for local testing.

## Supabase

1. Create or select a dedicated EvacSense project. Apply [the database schema](database/evacsense.sql) and [the runtime permissions](database/runtime-access.sql), in that order. Keep the private `evac` schema out of the Data API's exposed schemas.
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
| `MXFACE_API_KEY` | Server-side MxFace subscription key for the optional Android photo check-in. |
| `EVACSENSE_FACE_CAMPUSES` | Comma-separated workspace IDs that authorize optional photo processing. |
| `EVACSENSE_FACE_PHOTO_KEY` | Separate 32-byte random Base64URL key for encrypted enrollment photos. Retain a protected backup when enabling photo check-in. |

Redeploy after saving the values. Check `/api/health` before testing sign-in. Vercel is the only public application origin. [Vercel environment variables](https://vercel.com/docs/environment-variables) · [Google web client setup](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid)

## Account sequence

1. **System Admin.** Add the setup-team Google account to `EVACSENSE_SETUP_ADMINS`. The user signs in with Google, adds a time-based account in their authenticator app on the first sign-in, and saves their one-time recovery codes. Later sign-ins require an authenticator code or an unused recovery code before opening **All campuses**.
2. **Campus Admin.** The System Admin enrolls the first campus administrator with an approved institutional email. Share the issued password privately and give the administrator the **Campus sign-in** link. For an existing campus, open **Manage setup → People & access** to add an Admin.
3. **Student, Teacher, and Drill Coordinator.** Add accounts from **People & access**. Both admin roles can view the campus roster, assign campus roles within their scope, and issue passwords or remove a person. System Admins also manage Campus Admin accounts. Removal ends the person's sessions and removes their enrollment photo. Drill records remain available. Re-enroll the same person with their original campus ID and email to issue a fresh password.
4. **Android.** In **Connection**, use the Vercel campus URL shown under **All campuses**, such as `https://your-evacsense-domain.example/campus/your-campus/`. Sign in using the institutional email and issued password. Build the release APK using the applicable campus URL and sign it with your release key.

## Test before promotion

1. Verify that System Admin sign-in requires Google and the authenticator step. Check that a code cannot be reused and sign-in attempts are rate-limited. Enroll a test student, sign in with the issued password, and check that the session ends after access is removed. Check that a campus Admin cannot assign Admin access or open a second campus's records.
2. Submit a floor plan as a Campus Admin. Use the System Admin wizard to review spaces and connections, publish the 3D map, and confirm the PDF and floor images load on the correct campus. Uploaded files are transferred in chunks below Vercel's per-request limit. [Vercel Functions limits](https://vercel.com/docs/functions/limitations)
3. Register real Wi-Fi radios, start a drill, and test the Android route, live updates, and marshal check-in with physical devices. The Vercel workspace uses automatic refresh for occupancy and map data. Check that blocking a pathway updates Android routing.
4. Verify the report and CSV export, then conclude the drill. Run the same checks on another workspace to confirm isolation.

New hosted workspaces start with empty accounts and maps. The restored CIT workspace uses its saved 3D directory, routing graph, and posted B1 plans in Supabase. The local demo includes portable accounts. The Vercel workflow uses marshal-confirmed check-in.

For a campus that enables photo verification, confirm a consenting test student can register and remove an enrollment photo. During a drill, test a fresh Wi-Fi reading at the assembly area and check both a matching and a mismatching selfie. A match is shown in the marshal dashboard. The marshal confirms physical arrival. [MxFace comparison API](https://mxface.ai/face-comparing/api-guide)

## Demonstrate room tracking with two routers

1. Put one router in each of two mapped rooms on the same floor. Broadcast both networks, preferably on the same Wi-Fi band with distinct network names, and note the BSSID for each selected radio. Keep the physical Android phone connected to the internet while it scans both signals.
2. Sign in as a System Admin. Go to **All campuses → Manage setup → Map configuration**, open the building, then select **Edit map → Wi-Fi positioning → Two-router room demo**. Save the BSSID and room for the first radio. Select **Add a radio** and save the second. The form confirms when both rooms on the floor have demo radios.
3. In the Android app, select the campus URL under **Connection settings**, then sign in with an enrolled test student. Enable Wi-Fi, Android location services, and precise location permission. Ask a Campus Admin or Drill Coordinator to start a presentation drill and open **Live occupancy**.
4. Keep the Android map open. Stand near the first router, then move near the second after the first room appears. Give the app at least one fresh scan at each spot. Both radios must be visible, and the stronger signal must reach −70 dBm or better with an 8 dB lead. The marker represents the estimated room center, and the drill dashboard labels the reading as a two-router demo.
5. Conclude the drill when finished. A System Admin can select each demo radio and use **Remove demo radio** to end the demonstration setup.

## Local checks

From `frontend`, run `npm ci`, `npm test -- --watchAll=false --runInBand`, and `npm run build:hosted`. Run `node --test server/serverless.test.cjs` for the API checks. Set `EVACSENSE_TEST_DATABASE_URL` only to a disposable TLS Postgres database to run the end-to-end API test, which creates test campuses.

Run `.\START-EVACSENSE.cmd --demo-auth` from the project root to use the local demo with SQLite. See [the Android build guide](mobile_android/README.md) for debug and release builds.
