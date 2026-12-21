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

## Working like P6 (release 2)

**Activity table**
- Drag a column edge to resize it (double-click the edge to fit), drag a header to move it, click a header to sort (Shift+click adds a second sort key). Widths, order, sort, grouping, filters and bar settings are saved with the project.
- **Layout ▾ → Columns…**: about 100 P6 columns in groups: General, Durations, Dates, Float, Percent Complete (Activity, Duration, Physical, Steps, Units, Cost, Schedule, Performance %), Units, Costs, Earned Value (PV, EV, SV, CV, SPI, CPI, ETC, EAC, VAC), primary / 2nd / 3rd baseline dates, durations, costs and variances, plus every activity code and UDF.
- **Formula columns** (Layout ▾ → New formula column…, or Project ▾ → User Defined Fields): e.g. `([Original Duration] - [Remaining Duration]) / [Original Duration] * 100`, `[Earned Value Cost] / [BL Budget at Completion] * 100`, `IF([Total Float] < 0, "Late", "OK")`. Live preview and error checking; usable in filters, grouping and Excel export.
- **Layouts**: save, open, overwrite and delete named layouts (Layout ▾ → Open / Save Layouts…).
- **Filters**: 18 default filters (Critical, Longest Path, Near Critical, Negative Float, Should Have Started/Finished, Look Ahead 2/4 weeks, Behind Baseline, Open Ends…), plus user filters with any field, any operator, all/any matching and dates relative to the data date (`@DD+14`).
- **Group and Sort** by WBS, activity code, status, type, calendar, float path, text UDFs…; group bands show summary dates, float, costs and weighted % complete.
- Gantt options: relationship lines, baseline and 2nd-baseline bars, float bars, % complete bars, labels, progress spotlight, levelling ghost bars; timescale days to years.
- **Export to Excel** (.xlsx, typed numbers and dates, current layout) and **Print** (A3 landscape).

**Editing in the view (release 3)**
- Click a cell to put the cell cursor on it; click again, double-click, press F2/Enter or just start typing to edit. Enter moves down, Tab moves right, arrows move, Esc cancels. Grey cells are calculated (read-only).
- Editors match the column: numbers and durations (days), % complete, dates (date picker or 15-Jan-27), drop-down lists (type, status, calendar, constraint, duration type, WBS, activity codes, indicator UDFs) and Predecessors / Successors typed as `A1000, A1010:SS+2d, A1020:FF-1d`.
- P6 rules: a Start typed on a not-started activity sets a Start On or After constraint; a Finish changes the duration; on started / completed activities they set the actual dates; Activity Status sets or clears actuals at the data date; duplicate Activity IDs and logic loops are refused.
- "Schedule automatically when a change affects dates" (F9 dialog, on by default) reschedules immediately in the app after each edit.
- In the Gantt chart: drag a not-started bar to move it (Start On or After), drag a bar's right end to change its duration, and drag from the round handle at either end of the selected bar to another bar to draw a relationship (dropping near the target's start or finish picks FS, SS, FF or SF).

**Timescale and panes**
- Drag the Gantt date header left to squeeze or right to expand; the scale switches between days, weeks, months, quarters and years as you go (Ctrl + mouse wheel also zooms, − / + buttons and presets in the toolbar, "DD" scrolls to the data date).
- Drag the divider between the table and the chart to share the width (double-click it to fit the table). Both are kept with the layout.

**Release 4**
- **Three-line timescale**: Year / Month / Day at day zoom; when squeezed the lower lines switch to weeks, quarters and months so labels stay readable. Year and month labels stay in view while scrolling.
- **Unlimited Gantt**: the timeline grows in both directions as you scroll past either end, so you can look years before or after the project.
- **Undo / Redo**: Ctrl+Z / Ctrl+Y (or Ctrl+Shift+Z) and toolbar buttons, up to 200 steps, covering cell edits, bar drags, links, details-panel changes, adds/deletes, dictionaries and the results of F9 / levelling / Update Progress. Layout and filter changes are not undone (as in P6). Inside a text box Ctrl+Z undoes typing as usual.
- **WBS roll-ups**: every WBS band (and code / field group) summarises everything below it: earliest start, latest finish, durations as the working-day span on the project calendar, summed costs, units, expenses and earned value, cost-weighted % complete, SPI/CPI and Units/Cost % from the totals, smallest float, baseline dates and variances from the group's own span, and formula columns evaluated on the totals.

**Driving logic navigation**
- Toolbar: **◀ Driving pred** / **Driving succ ▶** (Alt+← / Alt+→) jump to the activity that drives / is driven by the selected one; **◀ Back / Fwd ▶** retrace your steps; **Trace ▾** shows only the driving path back to its start or forward to its finish (✕ clears it).
- Relationships tab: "Why it sits here" explanation, Driving badges, relationship float, start / finish / total float / status of each predecessor and successor, **Go To** buttons and **Copy list**.

**View options**
- **View ▾** shows any combination of the Activity Table, the Gantt Chart and the Activity Details panel (presets: Table + Gantt + Details, Table + Gantt, Table + Details, Gantt + Details, Table only, Gantt only). The choice is saved with the layout.
- **Scroll Gantt to selected activity** (View ▾, on by default): clicking an activity in the table brings its bar into the Gantt window.

**Changing levels (WBS and activities)**
- Toolbar ⇤ / ⇥ / ▲ / ▼ (or Alt+Shift+← → ↑ ↓) on the selected row:
  - WBS: **Promote** (level 2 → 1, placed right after its old parent), **Demote** (level 1 → 2, under the WBS element above it), **Move up / down** within the level. Sub-WBS and activities move with it and roll-ups follow.
  - Activity: **Promote** moves it to the parent WBS (level 1 → project level), **Demote** moves it into the first WBS element one level below.
- Numbered WBS codes are recalculated after a level change (e.g. 1 demoted under the element above becomes 1.1, and the codes below close up); custom codes such as CIV are kept. All changes can be undone with Ctrl+Z.

**Right-click menu (as in P6)**
- Activity Details, Cut / Copy / Paste (Ctrl+X/C/V), Fill Down (Ctrl+E), Add (Ins), Delete (Del), Dissolve, Renumber Activity IDs, Export to Excel, Assign ▸ (Predecessors, Successors, Resources, Activity Codes, Expenses, Steps, UDFs), Link / Unlink Activities, Columns, Line Numbers, Table Font and Row, Filters, Group and Sort, Expand All / Collapse All (Ctrl+Num + / −), Collapse To ▸ Level n.
- Select several activities with Ctrl+click or Shift+click. Copy + Paste makes new, not-started copies (with the logic between them, resources and expenses) in the selected WBS; Cut + Paste moves the activities. Copy also puts the rows on the Windows clipboard for Excel.
- Activities are listed in Activity ID order within each WBS unless you sort by a column.

**Project details (Projects page, and Project ▾ → Project Details…)**
- General (ID, name, status, responsible manager, client, location, currency, description), Dates (planned start, must finish by, data date, anticipated start / finish, scheduled and actual dates), Notebook, Defaults (duration type, % complete type, activity type, cost account, calendar, default duration, Activity ID prefix / suffix / increment, increment from the selected activity) and Settings.
- New activities use these defaults; Activity IDs are numbered prefix + suffix, then + increment (from the selected activity when that option is on).

**Project data**
- Activity codes (hierarchical values, colours), user defined fields (text, number, cost, date, indicator, formula), activity steps with weights driving physical %, expenses with cost accounts, duration types (Fixed Duration & Units, Fixed Duration & Units/Time, Fixed Units, Fixed Units/Time), levelling priority.
- XER import/export now includes ACTVTYPE/ACTVCODE/TASKACTV, UDFTYPE/UDFVALUE, TASKPROC (steps), PROJCOST (expenses) and ACCOUNT.

**P6 menus (File, Edit, View, Project, Enterprise, Tools, Admin) and toolbar**
- The Activities window has P6's menu bar, item for item, with icons and shortcuts, plus a P6-style icon toolbar (groups can be hidden from View → Toolbars) and a status bar.
- **File**: Open (Ctrl+O), Close All, Import, Export (XER, Excel, project web site HTML, JSON backup), Print Preview, Print, Refresh Data (F5), Exit.
- **Edit**: Undo/Redo, Cut/Copy/Paste, Add, Delete, Dissolve, Renumber Activity IDs, Assign ▸, Link/Unlink, Fill Down, Select All (Ctrl+A), Find (Ctrl+F) / Find Next (F3), Replace (Ctrl+R), Spell Check (F7, browser spell checker on activity names), User Preferences (date format, show time, duration decimals).
- **View**: Layout ▸, Show on Top / Bottom ▸, Bottom Layout Options (which Activity Details tabs show, in which order), Bars, Columns ▸ (Customize, Default, Adjust Column Widths), Time Scale, Filter By ▸ (every built-in and user filter), Group and Sort by ▸ (WBS, none, status, type, calendar, activity codes…), Progress Spotlight, **Progress Line**, Attachments ▸ **Curtains** (shaded date ranges), Line Numbers, Activity Critical Path ▸, Check Schedule ▸, Table Font and Row, **Hint Help** (Alt+F1: dates, durations, float on hover), Status Bar, Zoom ▸, Expand / Collapse / Collapse To, Toolbars ▸, Reset / Lock All Toolbars. Activity Network items are shown greyed out (no network view yet).
- **Project**: Activities, Additional Activities View (second window), **Resource Assignments** (all assignments, with role and resource curve), **WBS** (tree editor with OBS responsible manager, roll-up dates and budget), Assign / Maintain Baselines (with baseline types), **Expenses** (with categories), **WPs & Docs**, **Thresholds**, **Issues**, **Risks** (probability × impact score, heat map, response plan, linked activities), Project Details, Set Default Project.
- **Enterprise**: Projects, **EPS** (Projects list grouped by EPS), **Tracking** (all projects: dates, % complete, budget, actual, at completion, CPI, critical count, float), **Project Portfolios** (filter Projects / Tracking), Resources, **Roles**, **OBS**, **Resource / Project / Role / Assignment Codes**, Activity Codes, UDFs, **Stored Images** (report logos), Calendars, **Resource Shifts**, **Activity Step Templates** (add to an activity's Steps tab), Cost Accounts, **Funding Sources** (Project Details → Funding), **Resource Curves** (bell, front/back loaded, double peak or your own; the resource histogram spreads units along the chosen curve), **External Applications** (listed in Tools).
- **Tools**: Schedule (F9), Check Schedule Report (DCMA 14-point), Level Resources (Shift+F9), **Apply Actuals** (actual units / costs follow % complete, optional new data date), Update Progress, **Recalculate Assignment Costs**, **Summarize** (this / all projects, feeds Tracking), Store Period Performance (named from the financial period), **Disable Auto-Reorganization** (Shift+F12), **Global Change** (IF conditions THEN set / add / multiply / append / replace / copy [Field], preview then commit, one undo step), **Monitor Thresholds** (raises Issues), **Issue Navigator**, **Visualizer** (printable timescaled Gantt), Reports ▸, **Report Wizard** (choose columns, WBS grouping, Gantt bars, totals, logo, issues / risks / documents; print / PDF, HTML or Excel), **Project Checker** (data completeness checks with Go To), **Publish** ▸ (project web site, layout as HTML / Excel), **Top Down Estimation** (spread a resource estimate over a WBS by duration), Schedule Comparison (Claim Digger).
- **Admin**: Admin Preferences (hours/day for new calendars, maximum baselines per project, default resource price), **Admin Categories** (baseline types, expense categories, document categories / status, risk types, units of measure, notebook topics), **Currencies**, **Financial Period Calendars** (generate monthly / weekly periods).
- Enterprise dictionaries are stored on the server (`GET/PUT /api/enterprise/:key`) and shared by all projects.

**Project row and WBS bands**
- With WBS grouping, the project itself is the top row (Project ID and name) and rolls up every activity and WBS beneath it — dates, durations, % complete, costs, earned value and the spreadsheet values. Collapse it to see the project total on one line.
- WBS bands use P6 classic level colours (project navy, then green, maroon, blue, red…); View → WBS Band Colours switches to light bands.

**Activity Usage Spreadsheet (P6 time-phased view)**
- **P6 bottom view**: View → Show on Bottom → *Activity Usage Spreadsheet* splits the bottom pane into the activity table (left) and the time-phased spreadsheet (right), under the table + Gantt chart on top — Gantt on the right, spreadsheet at the bottom, activity entry on the left. The two bottom halves scroll together; drag the bar above to resize. View → Show on Top can also put the spreadsheet beside the table instead of the Gantt chart.
- Right-click the spreadsheet → **Spreadsheet Fields…** opens the P6 Fields dialog: Available Options grouped **Cumulative / Time Interval** × **Costs / Earned Value / Financial Period Value / Units**, ▶ ▶▶ ◀ ◀◀ to add and remove, ▲▼ to order, OK / Cancel / Apply / Default.
  - Costs: Actual, At Completion, BL Project Actual, BL Project, BL1 Actual, BL1, Budgeted, Remaining, Remaining Late — each for Expense, Labor, Material, Nonlabor and Total.
  - Units: the same measures for Labor and Nonlabor units.
  - Earned Value: Actual Cost, Earned Value Cost / Labor Units, Estimate At Completion Cost / Labor Units, Estimate To Complete (cost / labor units), Planned Value Cost / Labor Units.
  - Financial Period Value: Past Period Actual Total Cost, Actual Units and Earned Value Cost from Store Period Performance.
- Time interval Day, Week, Month, Quarter or Year; WBS bands roll up their activities; a Total column; the data-date period is highlighted. Actuals are spread from actual start to actual finish / data date, remaining over the remaining early dates, remaining late over late dates, budgeted over the planned dates, baselines from the baseline snapshot, and resource curves are applied. Right-click → Export Spreadsheet to Excel.

**Progress and analysis**
- **Status tab progress entry**: once **Started** is ticked, Physical % Complete and Activity % Complete can be typed in (Enter or leave the field to apply). Remaining Duration follows the % entered: RD = OD × (100 − %). Resource units follow too: each assignment's units at completion are split into Actual = AtC × % and Remaining = AtC × (100 − %), so actual and remaining cost follow. Ticking **Finished**, or entering 100 %, marks the activity 100 % complete: RD 0, physical 100 %, all steps 100 %, remaining resource units and expense costs moved to actual. Each change reschedules and can be undone with Ctrl+Z.
- **Tools ▾ → Update Progress**: statuses all work planned before a new data date as scheduled, then reschedules.
- **Store Period Performance** and the Period Performance report (period vs cumulative actual cost, units, EV, period CPI).
- **Resource levelling** (Tools ▾ → Level Resources, or "Level resources during scheduling" in F9): serial levelling by priority / early start / float against each resource's Max Units/Time, optionally within float only; shows delayed activities and any remaining over-allocation.
- **Multiple float paths** (F9 dialog): free-float (driving) or total-float method, chosen end activity, number of paths; Float Path / Float Path Order columns and report.
- **Claim Digger**: compares the current schedule with any baseline or other project: added/deleted/changed activities and relationships, field-by-field; exports to Excel.
- **Windows Analysis**: forecast-completion movement and cumulative delay per update window, with the longest path and the most-slipped critical activities at each update. Save each monthly update as a baseline (baselines now keep a full snapshot).
- Primary, 2nd and 3rd baselines can be assigned at the same time.

## Not yet implemented / known differences from P6

- Multi-project (EPS) scheduling and inter-project links; global vs project scope for codes (codes, UDFs and layouts are per project)
- Resource curves (spreads are linear), resource roles, rate types, shifts; levelling does not split activities or level in-progress work
- Global Change, Undo, Issues/Risks/Thresholds, Notebook topics, WBS milestones, Expected Finish, Suspend/Resume affecting the schedule
- Users, roles and permissions (OBS) – the API has no authentication
- Level of Effort activities show no float; "Actual Dates" scheduling option behaves like Retained Logic
- XER export has been verified by re-importing into Keystone; test in your P6 version before relying on it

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
