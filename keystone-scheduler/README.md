# Keystone Scheduler

A full-stack CPM project scheduling system that follows Primavera P6 scheduling rules:
WBS, activities, FS/SS/FF/SF relationships with lags, calendars, constraints, progress
(retained logic / progress override), total & free float, longest path, baselines,
resources & costs, earned value, DCMA checks and XER import/export.

```
packages/engine   CPM engine (TypeScript, no dependencies) + unit tests
server            Express API; SQLite store (server edition) or JSON-file store (desktop)
web               React front end (activity table + Gantt, details, calendars, resources, EVM, reports)
desktop           Electron Windows app: embeds the API and shows the UI in a native window
```

## Windows desktop app

The desktop app runs the same API inside the app on `127.0.0.1` (random free port), so no
Node.js, server or browser is needed on the user's PC. It keeps data as JSON files in
`%APPDATA%\Keystone Scheduler\data`. The File menu has Back Up Data, Restore Data from Backup and
Open Data Folder.

**Get the Windows build:** on GitHub open **Actions → "Keystone Scheduler - Windows desktop
build"**, pick the latest run and download the **Keystone-Scheduler-Windows** artifact. It contains:

- `Keystone-Scheduler-<ver>-win-x64.exe` – installer (choose folder, desktop shortcut)
- `Keystone-Scheduler-<ver>-portable.exe` – single-file app, no install
- `Keystone-Scheduler-<ver>-win-x64.zip` – unzip and run `Keystone Scheduler.exe`

Push a tag such as `keystone-v1.0.1` to publish these as a GitHub Release.

**Smart App Control / SmartScreen:** the builds are unsigned unless you add a code-signing
certificate, so Windows Smart App Control will block them. Either have IT allow the app, or buy a
code-signing certificate and add it as repository secrets `WIN_CSC_LINK` (base64 of the .pfx) and
`WIN_CSC_KEY_PASSWORD`; the workflow then signs automatically.

Build locally: `npm run desktop` (run in development) or `npm run desktop:win` (on Windows; on
Linux/macOS building the installer needs Wine, the .zip builds without it).

## Run it

Requires **Node.js 22.5 or later** (uses the built-in `node:sqlite`).

```bash
npm install
npm test            # engine tests (CPM math checked against hand-calculated P6 results)
npm run build       # builds web + server
npm start           # http://localhost:4000  (API + UI)
```

Development with hot reload: `npm run dev` (API on :4000, UI on :5173).

Environment variables: `PORT` (default 4000), `DB_FILE` (default `server/data/keystone.db`).
On first start the database is seeded with standard calendars (Mon–Fri, Sun–Thu, Sat–Thu,
7-day, 24-hour), sample resources and a demo marine berth project with a baseline.

Docker: `docker build -t keystone . && docker run -p 4000:4000 -v keystone-data:/app/server/data keystone`

## Scheduling rules implemented (engine: `packages/engine/src/cpm.ts`)

| Area | Behaviour |
|---|---|
| Units | Durations, lags and float held in working hours; shown in days using the calendar's hours/day |
| Calendars | Weekly work periods + date exceptions; start dates snap forward to the next work period, finish dates snap back to the end of the previous one (e.g. finish 17:00 Fri → successor 08:00 Mon) |
| Relationships | FS, SS, FF, SF with positive lag or lead |
| Lag calendar | Predecessor (default), Successor, 24-hour, Project default |
| Data date | All remaining work is scheduled on or after the data date |
| Progress | Retained Logic, Progress Override, Actual Dates (treated as Retained Logic); SS links into a started successor are treated as satisfied |
| Constraints | Start/Finish On or After, On or Before, Start On, Finish On, Mandatory Start/Finish, As Late As Possible; primary + secondary |
| Project | Must Finish By sets the late finish of open-ended activities; otherwise project early finish is used |
| Total float | Finish float (default), Start float, or Smallest; milestones use their own date |
| Free float | Smallest gap to any successor (relationship type aware), capped at total float |
| Critical | TF ≤ threshold, or Longest Path; option to make open-ended activities critical |
| Longest path | Traced back from the latest-finishing activity through driving relationships |
| Activity types | Task/Resource dependent, Start/Finish milestone, Level of Effort, WBS Summary |
| Log | Loops, open ends, out-of-sequence progress, actuals after data date, constraints, negative float |

Percent complete types: Duration, Physical, Units. EVM: PV from the assigned baseline spread
linearly over working time; EV = BAC × % complete; EAC = AC + ETC and BAC / CPI; SPI, CPI,
TCPI, VAC, BEI. With no baseline assigned, the current project acts as its own baseline.

## Not yet implemented / known differences from P6

Treat these as the backlog before using it for contractual schedules:

- Resource levelling, resource curves (spreads are linear) and expenses
- Duration types other than Fixed Duration & Units (no units/time-driven duration changes)
- Multi-project schedules and inter-project relationships (single project per schedule run)
- Activity codes, UDFs, steps, saved layouts/filters, global change, undo
- Level of Effort shows no float (P6 calculates one)
- Planned dates are not maintained separately from early dates
- Users, roles and permissions (OBS) – the API has no authentication
- XER export follows the P6 table layout but has only been verified by round-tripping through this
  system's own importer; test an export in your P6 version before relying on it
- "Actual Dates" scheduling option behaves like Retained Logic

## API (selection)

```
GET/POST           /api/projects                 list / create
GET/PUT/DELETE     /api/projects/:id
POST               /api/projects/:id/schedule    { dataDate, options }  -> { ok, project, log }
GET/POST           /api/projects/:id/baselines   PUT /api/projects/:id/baseline { baselineId }
GET                /api/projects/:id/evm?interval=Month|Week
GET                /api/projects/:id/histogram/:resourceId?interval=Week
GET                /api/projects/:id/dcma
GET                /api/projects/:id/export/xer
POST               /api/import/xer               (body: XER text)
GET/POST/PUT/DELETE /api/calendars, /api/resources
```
