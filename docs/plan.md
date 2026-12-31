# Plan

## Decision
Nurses have no API, so we are building a click-to-run Chrome extension. First check the export some hospital scheduling apps already have, because it may be enough.

## Phases
1. **Built.** Page readers for three documented views, review screen, .ics export, typed-shift fallback, redacted page capture, tests, CI. Google sync with a calendar picker, a check of what is already there, and in-place updates. Sync is tested against a stand-in for Google, not the real service.
2. **First session with a nurse.** Follow `testing.md`. Check the app's own export, capture the real page, fix one reader, compare every shift.
3. **Google sync.** Turn it on using `deploy.md` once reading is trusted. Test add, change, remove and restore on a throwaway account.
4. **More nurses.** Unlisted Chrome Web Store listing. Collect redacted captures from other hospitals.

## Stop or change course if
- The app's export puts shifts in Google Calendar reliably. This may not be needed.
- The web portal offers a calendar feed. Subscribe to it instead.
- The portal opens only on hospital computers. Use typed shifts, or look at reading screenshots.

## Unknown until we see the real page
Which view nurses use, its HTML, whether it sits in a frame from another site, whether the tooltip is present before hovering, how overnight and cancelled shifts appear, and whether the page loads its shifts as JSON. If it does, reading that JSON may be steadier than reading the page.

## Known limits
- Each press reads one page. For several months, open each month and repeat.
- A .ics file cannot remove a dropped shift. Google sync can.
- Updates happen when the user opens the schedule and presses the button. Nothing runs in the background, because the page can only be read while they are signed in.
- The schedule list does not say which dates it covers. Shifts dropped from its start or end are pointed out, not removed. The monthly view can remove them.
- If two shifts change on one day, sync removes and adds instead of moving the events, so notes on them are lost.
- After a second computer or a reinstall, the default option makes a second "Work shifts" calendar. Picking the existing one from the list avoids that, but its events are then treated as someone else's.
