# Rozana Kharcha — iPhone web preview

Standalone offline-capable PWA port of the tested native 1.1.0 app. This repository is separate from the Android/iOS Expo project. No personal ledger, secret pairing keys, Sheet IDs or deployed Apps Script URL are committed.

## Run
Use Node 22.12+ (or 24).
```
npm ci
npm run build
npm run preview
```
The production output is `dist/`. The checked-in `docs/` is a reproducible static release for GitHub Pages (main / docs). Rebuild and replace docs on new releases. HTTPS is needed on a real iPhone for the service worker and encrypted credential vault.

## Install
In Safari, open the published GitHub Pages URL, select Share → Add to Home Screen, and open the installed app online once so all files can cache. After that it can reopen offline. Configure the Google Apps Script /exec URL in Settings, then pair each profile with its existing pairing key. Enter only the deployment URL and keys you personally trust.

## Preview boundaries
- UI, ledger calculations, batches, range reports, chart, profile management and revision-aware sync logic reused from the native app.
- SQL.js persists SQLite database snapshots in localStorage. It is not the native SQLite filesystem; quotas and browser/OS storage eviction apply. An encrypted browser IndexedDB vault holds credentials and cached PINs; it is not equivalent to native Keychain protection. A PIN is a UI lock, not encryption of ledger rows. Use a trusted device, avoid concurrent tabs, sync and export CSV regularly.
- Data & local backups → Export current ledger CSV downloads a copy outside the app. Intentional reset and profile deletion are disabled in this preview until backup behavior is verified on physical iOS. Existing remote reset/delete handling still requires a local snapshot before clearing.
- Browser smoke test covers offline reload, entry, batch save and persistence. Live Google Sheets sync (including browser CORS), iPhone installation, durable storage and PIN handling require device testing before relying on real records. No changes to the Google Apps Script backend are included.
