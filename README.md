# Bijna

Bijna is a road safety prototype built for the 2026 Polderr Make It Visible hackathon in Leiden. After a simulated near-miss, the driver can report what happened by voice. The app structures the report and adds it to a case for the junction. A municipality dashboard shows the evidence, case owner, deadline and status.

The demo models the Einsteinweg–Ehrenfestweg cycle crossing in Leiden Bio Science Park. Seed reports, routing and case responses are illustrative.

## Run locally

Use Node.js 18.17+ and desktop Chrome with WebGL enabled.

```sh
npm ci --prefix server
node server/server.js
```

Open [the simulator](http://localhost:8000/sim/?demo=1) to try a prerecorded story with no microphone or API key. Click to start, drive with the arrow keys or WASD, and use Space to brake. **N** triggers the cyclist for rehearsal. Press **R** to open the report panel and press **R** again once the sample story has appeared. Press **M** to open the municipality overlay. The case can move through **Assigned**, **Measure planned**, and **Fixed**. Click **Back to the car** to see the illustrative change at the crossing. Press **0** to reset the demo.

- [Live microphone simulator](http://localhost:8000/sim/) uses Chrome speech recognition. Grant microphone access on localhost.
- [Reporting panel](http://localhost:8000/voice/panel.html) also accepts typed stories.
- [Municipality dashboard](http://localhost:8000/voice/dashboard.html) can open on its own.

The server prints its actual port on startup. All demo views must use that same origin. Refreshing an app page clears manual reports and leaves demo reports in place.

For optional Gemini extraction, copy `.env.example` to `.env`, set `GEMINI_API_KEY` locally, and restart. Without a key, the app structures reports using local rules. Configured Gemini extraction sends the transcript and incident context to Google. The app does not record audio or send reports to the municipality.

```sh
npm test --prefix server
```

## Team

- **Can Nuri** ([@cannuri454-gif](https://github.com/cannuri454-gif)) — reporting workflow, extraction and municipality dashboard.
- **Ulaş Ahmet Kıraç** ([@Mankiwtsu](https://github.com/Mankiwtsu)) — 3D driving simulator, junction scene and simulator controls.

The street and building data are from [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under ODbL. The simulator uses [Three.js](sim/vendor/LICENSE), the dashboard uses [Leaflet](voice/vendor/leaflet/LICENSE), and the interface uses [DM Sans](voice/fonts/DM-Sans-OFL.txt).
