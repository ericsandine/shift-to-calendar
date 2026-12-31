# Working in this repo

Chrome MV3 extension, TypeScript, no framework, no server.

**What it reads:** the employee schedule pages of a hospital staff scheduling product that gives nurses no API access. This repo is public and never names it; see Naming. Maintainers keep the name in `private/product.md`.

Read `docs/plan.md` for what is next.

## Commands
`pnpm check` (types, unit tests, build) and `pnpm e2e` (real Chromium) must both pass before a commit. They are independent, so run them at the same time.

## Map
- `src/adapters/` read a page into `RawEntry` objects. One file per schedule view. `index.ts` picks the most complete result.
- `src/core/` is pure logic with no DOM or Chrome APIs: time, planning, IDs, .ics.
- `src/google/` holds `sync.ts` (pure comparison) and `client.ts` (HTTP and auth).
- `src/capture/redact.ts` makes the shareable page layout. `src/scan.ts` runs inside the page.
- `src/background.ts` handles the button. `src/ui/` is the review tab.
- `design/` holds the icon artwork. After changing it, run `node scripts/icons.mjs` to redraw the PNGs.
- `docs/images/` holds README pictures, taken from the made-up test pages. After changing the review tab, run `pnpm screenshots`. Never use a picture of a real schedule.

## Rules that protect the user
A wrong or missing shift can make someone miss work.
1. Never guess silently. If an adapter cannot read something, add a warning.
2. Never use start + hours as the end time. Hours leave out unpaid lunch. The user confirms the end.
3. Removals need a known date range, zero warnings, a future event we own, and the user's confirmation. An unticked shift that is still on the page is held, not removed, unless the user unticked it just now.
   Update events with PATCH, never PUT, so reminders and notes survive. Never touch events without our owner tag unless the user opts in, and never delete one the user made.
4. Changing `shiftId` or the shift `key` format duplicates every event already on someone's calendar. Do not, without a migration.
5. Recognise pages by content, never by host or path. Both vary by hospital.
6. Calendar output carries times and the user's own title only: no codes, units or coworkers.

## Naming
Never name a scheduling product, its maker or a hospital in code, tests, docs, commits, store text or captures. Say "the scheduling site". Notes that need names or links to product documents go in `private/`, which git ignores.

## Releasing
Raise `version` in `package.json`, commit, then push a matching tag such as `v0.2.0`. GitHub runs every check and publishes the zip.

## Adding or fixing a page reader
1. Put a redacted capture in `test/fixtures/real-<view>-<yyyy-mm>.html`. Read it through for personal data first. Remove product and hospital names. Never commit an unredacted page, a HAR file, a username or a hospital ID.
2. Write the expected shifts as a failing test, checked against what the user says is right.
3. Change one adapter until it passes, keeping the other fixtures green.
4. Synthetic fixtures are guesses. When a real page disagrees with one, the real page wins.
