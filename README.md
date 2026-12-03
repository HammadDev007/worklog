# WorkLog

A private, offline-first desktop time tracker for people who bill by the hour or just want an honest record of the day. WorkLog asks what you worked on at a fixed interval, keeps the answer attached to the time it belongs to, and never invents work you did not do.

Built with Electron 45, React 19, TypeScript, Tailwind CSS 4, and SQLite (better-sqlite3 + Drizzle ORM).

## What it does

- **Check in, check out.** Set a planned duration (target, never an automatic checkout) and a reminder interval.
- **Anchored reminder grid.** Reminders fire on exact slots measured from the session anchor. Changing the interval re-anchors future slots without duplicating reminders.
- **A real alarm window.** A separate always-on-top window rings, shows the interval being logged, and accepts the entry. Sounds are generated in-app; no external files.
- **Ten-minute entry grace.** A fired reminder opens a pending entry. If it is still unanswered ten minutes later it is auto-saved as “No activity reported” at the original slot, then the next slot is queued.
- **Sleep and downtime detection.** A main-process heartbeat plus wall/monotonic clock comparison catches suspended machines, clock changes, and crashed sessions. Everything that came due while the machine was unavailable becomes grouped missed time instead of a burst of fake alarms.
- **Stale-session freeze.** After three consecutive unanswered reminders the schedule freezes, so a forgotten session cannot fill a day with noise. Resume with a fresh anchor or check out.
- **Reconciliation.** Missed blocks can be described in one note, split per slot, or written off as machine-unavailable time (excluded from net work).
- **Breaks.** Break start/end are recorded separately and excluded from net working time. The reminder clock re-anchors on resume.
- **Reports.** Daily, weekly, and monthly views with planned-versus-actual metrics and charts.
- **Exports.** Excel (`.xlsx`), Word (`.docx`), and full JSON export.
- **Backups.** On-demand and pre-migration SQLite backups, plus restore from the Settings screen.
- **Native desktop behavior.** Tray controls, launch at login (packaged builds), close-to-tray, start minimized, light/dark/system themes, 12/24-hour time, configurable week start.

## Getting started

Prerequisites: Node.js 22+ and npm on Windows 10/11.

```bash
git clone https://github.com/HammadDev007/worklog.git
cd worklog
npm run bootstrap
npm run dev
```

`npm run bootstrap` installs dependencies with lifecycle scripts disabled, then runs Electron's own installer. This is deliberate: `better-sqlite3` ships a prebuilt N-API binary for Electron, and an implicit `node-gyp` build would require a full C++ toolchain.

Useful commands:

| Command | Purpose |
| --- | --- |
| `npm run dev` | Vite dev server + Electron with hot reload |
| `npm run build` | Production bundle in `out/` |
| `npm start` | Preview the production bundle |
| `npm run typecheck` | Type-check main/preload and renderer projects |
| `npm test` | Unit and service tests (Vitest) |
| `npm run test:e2e` | Build, then drive the real Electron app with Playwright |
| `npm run dist` | Build the NSIS installer into `release/` |
| `npm run icons` | Regenerate `build/icon.ico` / tray assets |

### Installer and packaged smoke test

```bash
npm run dist
WORKLOG_PACKAGED_SMOKE=1 npx playwright test tests/e2e/packaged.spec.ts
```

The packaged test launches `release/win-unpacked/WorkLog.exe`, checks in, verifies SQLite and the preload bridge are live, then checks out. The installer is written to `release/WorkLog-0.1.0-x64.exe` (unsigned; Windows SmartScreen may warn).

## How time is modeled

- All timestamps are Unix epoch milliseconds written by the **main process**. The renderer only formats them.
- A session stores its planned duration, interval, anchor, next reminder, consecutive timeouts, and pause reason.
- Reminders are persisted rows (`scheduled` → `firing`/`acknowledged` → `completed`, or `expired`/`missed`/`cancelled`/`suppressed`). Firing atomically claims the pending row, so a tick, a restart, or a clock jump cannot double-fire.
- Each activity owns a fixed `[period_start_at, period_end_at)` interval and points at the reminder that created it. Editing text never moves the interval.
- `net = elapsed - breaks - machine-unavailable`. Planned duration is a target; WorkLog notifies when it is reached and leaves checkout to you.
- The ticker (5 s) is only a hint. After a restart, the persisted grid is authoritative: stale reminders become missed intervals, unrung future slots stay scheduled, and a gap over 90 s triggers catch-up.

## Architecture

```
src/
  main/            Electron main process (owner of time, DB, windows, tray, IPC)
    db/            Drizzle schema, migrations, connection, repositories
    services/      Engine (session/reminder state machine), reports, exports, backups
    alarm.ts       Alarm window + generated audio window
    ipc.ts         Typed, validated IPC handlers
  preload/         contextBridge API (contextIsolation + sandbox)
  renderer/        React UI: dashboard, activities, reports, calendar, settings
                   plus separate alarm and audio entry points
  shared/          Types, IPC contracts (Zod), constants, pure date/schedule domain
tests/             Vitest unit/service tests + Playwright Electron E2E
```

- Renderer windows run sandboxed with `contextIsolation`, no Node integration, and a denylist navigation policy.
- Every IPC payload is validated with Zod before it reaches the engine.
- SQLite runs in WAL mode with foreign keys and a single-open-session partial unique index.
- Database location: Electron's `userData` directory (`%APPDATA%\<app>` on Windows). Set `WORKLOG_DB_PATH` to point at a different file, which is also how the E2E tests isolate state.

## Verification

The repository ships with 41 unit/service tests and 3 Playwright Electron tests:

- schedule/domain math (anchors, slot generation, net time, month and week boundaries)
- session lifecycle, interval changes, atomic firing, auto-save deadlines, stale freeze, clock jumps, startup repair, break re-anchoring
- grouped reconciliation in all three modes
- report aggregation and ZIP-level assertions on generated `.xlsx`/`.docx` output
- backup creation and restore
- full UI flow: check-in → break/resume → navigate every page → restart → checkout
- a real alarm: fire, ring, save, continue
- packaged executable: start, check in, verify DB, check out

```bash
npm run typecheck
npm test
npm run test:e2e
```

## Notes and limits

- Windows-first: the installer target is NSIS x64. The Electron code is portable, but tray/login-item behavior is only verified on Windows.
- The installer is unsigned. Add a code-signing certificate in `electron-builder.yml` before distributing.
- Data stays local. There is no account, sync, telemetry, or network call at runtime.
