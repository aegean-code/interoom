# Private messaging browser checks

Start the existing Vite development preview and open `/tests/browser/messaging.html`. The mobile wrapper is `/tests/browser/messaging-mobile.html` (390px iframe).

This harness runs the real messaging components, RPC adapter, and SQL migrations in an isolated PGlite IndexedDB database. Its two explicitly local fixtures never connect to Supabase and never appear in production. Both-account view exercises inbox updates, reply delivery, read receipts, blocking, reports, deletion, opt-in presence and the notification bell. Send a local message while the recipient has its conversation closed to check the badge, mark-read controls and opening the conversation from its notification. Refresh retains the local conversation history. Clear this origin's IndexedDB to reset local fixtures after schema changes.

The in-page subscription bus substitutes for Supabase Realtime. It verifies component behavior, **not** hosted WebSocket delivery or Supabase authentication. The release gate still requires two controlled registered accounts on a preview using the real Supabase project.

These HTML files are development-only entries; Vite's production build uses root `index.html` and does not ship this fixture or local database engine.

## Full application and motion checks

Use an isolated Vite build. The CommonJS scripts use Playwright from your test environment. They do not add a runtime dependency. If needed, install Playwright in a separate tools folder and expose that folder’s node_modules via NODE_PATH. Set CHROMIUM to the executable path to use a system Chromium.

```sh
VITE_SUPABASE_URL=https://fixture.invalid VITE_SUPABASE_PUBLISHABLE_KEY=isolated npm run build
npm run preview -- --host 127.0.0.1 --port 4173 --strictPort
```

In a second terminal run the following commands.

```sh
TEST_BUILD=1 node tests/browser/motion.cjs
TEST_BUILD=1 node tests/browser/profile.cjs
TEST_BUILD=1 node tests/browser/social.cjs
TEST_BUILD=1 node tests/browser/routes.cjs
```

For a development run use the same two Vite variables with `npm run dev -- --host 127.0.0.1 --port 5173 --strictPort` and omit TEST_BUILD. Always run the motion checks against the optimized build before release, since the CSS optimizer can change time units.

The local fixture intercepts Supabase HTTP requests and the fixture WebSocket, blocks other origins and mocks the attachment endpoint. The guest check opens recovery without sending email. Database authorization is tested separately with `npm test`.
