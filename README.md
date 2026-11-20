# EvacSense

Campus evacuation management with a building explorer, live drill occupancy, attendance reports, and account administration.

See [deployment and staging tests](DEPLOYMENT.md) for the Vercel website and API, Supabase, and Android release builds.

## Run locally

1. In `frontend`, run `npm ci`.
2. Copy `frontend/.env.example` to `frontend/.env.local` and set `REACT_APP_API_URL` to your backend's address. Restart the frontend after changing this value.
3. Start the configured backend with Java 17 or newer and Maven: `mvn spring-boot:run` from `backend`. Its default port is 5000. Use your existing database configuration.
4. Run `npm start` from `frontend` and sign in with an existing staff account.

Run the portable launcher and sign in on the EvacSense homepage. System Admin accounts open the setup workspace to enroll campuses and accounts, set up mapping and Wi-Fi, and process campus plan submissions. Campus Admins manage people and submit plans. Campus Admins and Drill Coordinators can run drills and manage temporary pathway blockages. Teachers and Students use their existing campus workflows.

## Building mapping

- On the CIT workspace, **Building map** opens the 3D campus directory. All 40 labeled locations from the supplied directory are selectable in the model or by name.
- Select **B1 · Dr. Nicolas G. Escario Sr. Building** to open its four-floor 3D reference model. Rooms, corridors, stair landings, and the central atrium are traced from the supplied plans. The dimensions are approximate. **View posted plan** displays the original for a selected floor. Doorway, route, and Wi-Fi configuration use the separate saved routing model.
- The other directory entries display their saved floor plans as they are added. The setup team can start **Set up building** directly from a location without a plan. The Android navigation screen also offers **Browse campus map** on CIT.

- The model renders the saved `xMin`, `xMax`, `yMin`, `yMax`, building, and floor of each space. There is no per-room display coordinate registry. Missing or invalid bounds are flagged instead of replaced with invented locations.
- Select a building, isolate a floor, switch between 3D and a 2D floor plan, drag to orbit, and use the zoom and floor separation controls. The room directory also works with a keyboard.
- Use **Edit map** to add a space or select a space and choose **Edit this space** to update its name, building, floor, or full boundaries. New buildings and levels appear from saved data.
- Codes prefixed with `ROOM-`, `CORRIDOR-`, `STAIR-`, and `EXIT-` identify rooms, corridors, stairs, and assembly destinations. Connect spaces in the editor's **Route connection** tab. Connections are bidirectional; costs must be finite and positive.
- Route previews use backend pathfinding, exclude recorded blockages, and refresh after map changes. Connection costs are shown as costs, not measured distances or travel times. Failed map refreshes hide route guidance until the graph is available again.
- Occupancy and reporting derive their floor lists from saved spaces. They support added floors and basements.
- Walkways are drawn as continuous paths through the floor plan, with right-angle turns around room boundaries. Room links start at doorways rather than room centres. Hallway tracks join successive connections into one route.
- Select **Step-by-step directions** to focus the current floor. The direction card beside the map advances manually; this does not claim to track the student's live position. Changes of floor use paired, labelled stair landings instead of diagonal lines through the building.
- In **Edit this space → Evacuation doorway**, record a measured `doorX` / `doorY` on the room boundary. Both coordinates are optional together. Without them the map estimates an accessible doorway and labels that limitation in the route panel.
- If a graph connection cannot be laid out around the saved rooms, the app shows **Geometry review needed** and withholds walking guidance for that route instead of drawing a shortcut through a room.

This is a schematic 3D model extruded from rectangular spatial bounds. Floor separation is illustrative. Walking paths use corridor tracks and the unoccupied area inside the mapped floor footprint, treating other room interiors as obstacles. Unmapped walls, locked doors, and unrecorded obstructions cannot be inferred. Compare the model and connections with the approved physical evacuation plan, and record actual doorway positions before relying on the guidance in the building.

## Verification

- Frontend build: `npm run build` in `frontend`.
- Frontend geometry and interaction checks: `npm test -- --watchAll=false --runInBand` in `frontend`.
- Backend geometry, API serialization, and pathfinding checks: `mvn test` in `backend`.

Unit tests use mocked repositories and make no database changes. Visual review uses an isolated local fixture; live deployment and end-to-end production database verification are separate steps.
