# Bijna local server

The complete demo works without an API key. It stores transcripts and case updates locally; it records no audio and sends nothing to a municipality. The route and municipal response workflow are explicitly a demonstration.

## Start in Chrome

From the `bijna` repository directory, in PowerShell, Terminal or Command Prompt:

```sh
npm install --prefix server
node server/server.js
```

Open [the report panel](http://localhost:8000/voice/panel.html?demo=1) and [the municipality dashboard](http://localhost:8000/voice/dashboard.html) in desktop Chrome. The panel demo is a reliable offline safety net. Use the panel without `?demo=1` to test the microphone and grant permission for localhost. Chrome speech recognition may need Google's speech service; offline rules do not make Chrome speech recognition itself offline. The canned transcript and typed transcript remain available without speech recognition.

When Ulash's simulator is merged, open [the stage](http://localhost:8000/sim/?stage=1). All windows and iframes must use exactly `http://localhost:8000` in the same Chrome profile: `127.0.0.1`, a different port or a different browser does not share its BroadcastChannel. The server binds only the local computer.

Node 18.17+ supports both offline and Gemini extraction. There is no framework or build step.

## Gemini key setup

Edit `.env` in the **bijna project root** (next to PRODUCT.md, not inside voice/):

```dotenv
GEMINI_API_KEY=YOUR_KEY_SET_LOCALLY
PORT=8001
BIJNA_OFFLINE=0
```

The local `.env` is ignored by Git and blocked by static serving. `.env.example` is the blank template included in the project archive. Never put a key in browser code, chat, screenshots or source control.

Stop the existing Bijna server, then run `node server/server.js` from the project root. The server loads this file at startup regardless of the terminal working directory. Existing shell variables take precedence; clear an old `BIJNA_OFFLINE=1` or set it to `0` when enabling the key. Restart after changing `.env`.

`GET /api/health` safely reports `apiKeyConfigured` and `extraction` without revealing the key. Configuration alone does not verify a key: submitting a demo or typed story should show **AI assisted** after a successful Gemini response. Offline mode indicates a fallback.

The default model is `gemini-3.5-flash-lite`; `MODEL_PARTIAL` and `MODEL_FINAL` override it. The server uses Google’s [Interactions API](https://ai.google.dev/gemini-api/docs/interactions-overview) with [structured JSON output](https://ai.google.dev/gemini-api/docs/structured-output) and `store: false`. Partial calls time out after 5 seconds and final calls after 20 seconds. Missing keys, quota errors, invalid output and timeouts use offline rules. No retry loop is used. Live key validity, quota and latency require testing with your key locally.

Without a key, the complete offline demonstration continues working. Set `BIJNA_OFFLINE=1` to force offline rules even with a key configured. Speech recognition remains separate from Gemini: the app sends only transcript and incident context to Gemini, never audio.

## Refresh behaviour

Refreshing the reporting page, municipality dashboard or simulator clears all non-demo reports before loading the workspace. Demo reports (including reports made in demo mode) and the status/measure of retained cases stay intact. Cases with no remaining demo reports and receipts for deleted reports are removed. Opening another page or switching tabs does not trigger cleanup. Other open dashboard/reporting tabs receive a cleanup notification.

`POST /api/reports/clear-manual` with `{}` performs this cleanup. The explicit Reset demo button still restores the original seed data and resets statuses.

## Chrome milestones and rehearsal

1. **Microphone:** open `/voice/panel.html`, grant microphone permission, choose English or Dutch and start a report. Confirm final and interim transcript text. If Chrome speech is unavailable, use demo or typed transcript.
2. **Extraction:** say a 15–20 second story including a cyclist, a blocked view, a time and an explicit suggested fix. Fields should fill before stopping. Unknown facts should remain empty. The Dutch message is inspectable; offline mode preserves the original quotation inside a conservative Dutch template.
3. **Integration:** reset the demo, confirm dashboard totals start at 22 target reports / 16 involving cyclists, then submit one cyclist story. The receipt must be report #23 with 17 of 23 involving cyclists. The dashboard should refresh from `REPORT_CREATED`. Seed and canned reports are demo data.
4. **Freeze rehearsal:** assign the case, plan “Raised crossing + clear sight lines”, then mark fixed. Confirm `CASE_STATUS_UPDATE` reaches the simulator. Reset, rehearse again, and make a screen recording before the pitch. Test both 1920×1080 and 1280×720. If iframe microphone permission fails, use two same-origin Chrome windows.

All seed and receipt counts are computed from stored reports. The target has 22 fictional seed stories (16 involve cyclists) over the preceding 14 months. Five other illustrative clusters contain three stories each. Seed timestamps move with each reset and retain Amsterdam commuter times. The user-selected main incident location is Einsteinweg × Ehrenfestweg beside the Collegezalengebouw, [OpenStreetMap node 4137265689](https://www.openstreetmap.org/node/4137265689). It was swapped with the three-report point; the former main junction retains those three demo stories. Other clusters are fictional stories placed at real, OSM-verified road junctions; their source node URLs are recorded in the seed data. Values in `shared/location.json` take priority. Road manager routing uses the shared street mapping and retains its “demo value, to verify” basis. There is no live NWB lookup.

## API contract

- `GET /api/health`: safe health/configuration summary, never the API key.
- `POST /api/extract`: `{transcript, context, mode: "partial"|"final"}` → report schema plus `_extraction: {provider, mode, reason?}`. Unknown scalar facts are `null`; unknown lists are empty. Simulator road users are retained, and additional participants require transcript evidence. Quotes are verbatim.
- `POST /api/reports`: `{reportId, transcript, context, report?, isDemo?}` → `{caseId, reportNumber, caseStats, routedTo}`. `reportId` is required and is the retry/idempotency key. Retrying the same ID returns its original receipt. `context` includes the shared bus fields, optionally `street`; location/time/speed are retained. Reports match the same intersection ID first, otherwise the closest case within 75 metres.
- `GET /api/cases`: ranked array of full cases; `GET /api/cases/:id`: one full case.
- `POST /api/cases/:id/status`: `{status, measure?, message?, owner?}` → full updated case. Status is `new`, `assigned`, `measure_planned` or `fixed`. A measure is required for planned/fixed. The default assigned owner is “Traffic safety team (demo)”.
- `POST /api/reset`: `{resetId?}` → reset receipt. All pages handling the same `RESET_DEMO` bus event should send `{resetId: String(message.ts)}`. Repeated IDs are harmless even if a new report arrived between them. Distinct reset actions restore the 37 seed stories and reset status, owner, receipts and measures.

Cases expose `id`, `intersectionId`, `locationName`, `lat`, `lng`, `street`, `status`, `owner`, `responseDeadline` (ISO), `measure`, `routedTo`, `reports` and computed `stats`. Stats include `total`, `cyclists`, `peakTimes` (array of local clock strings), `firstReported` (ISO), `firstReportedLabel`, `topFactors`, `topFixes`, `atRisk` (`{label,count}` arrays), `timeline` (`{month,count}`), `severityScore`, `demoReports` and `realReports`. Ranking uses summed severity, equivalent to count × mean severity. Each stored report has `id`, `reportId`, `caseId`, `transcript`, `timestamp`, `context`, `report`, and `isDemo`.

## Storage and verification

State is written to `server/data/state.json` using a serialized queue and an atomic rename. A malformed state file stops startup rather than silently discarding reports. Stop the server before moving or backing up storage. `BIJNA_DATA_DIR` selects a separate data directory for tests; `PORT` overrides 8000. Static serving exposes the public app directories but blocks server files, stored reports, dotfiles, dependencies and path traversal. API writes reject mismatched Origin headers.

```sh
npm test --prefix server
```

The tests use isolated temporary storage under `server/test/` and do not alter demo data. They cover seed counts and timing, extraction and unknowns, immutable context, report #23, 75-metre matching, concurrent writes, duplicate submissions, reset deduplication, status changes, safe static serving, and the optional API adapter's structured output/error/timeout paths. Hardware, microphone permissions and the partner's actual simulator remain Chrome integration checks.
