# Deploying

| Stage | How | Cost | Review |
|---|---|---|---|
| First test | Load unpacked from the [release zip](install.md) | Free | None |
| A few nurses | Chrome Web Store, Unlisted | $5 once | Usually days, sometimes weeks |
| Anyone | Chrome Web Store, Public | Same | Same |

An unpacked copy needs Developer mode left on and does not update itself. A `.crx` file cannot simply be sent to someone on Windows or macOS. Hospital-managed computers often block extensions. Chrome on iPhone does not run them; an iPhone version would be a Safari extension, which needs the $99 a year Apple programme.

## Chrome Web Store
1. Register at the [developer dashboard](https://chrome.google.com/webstore/devconsole) with 2-Step Verification on. The account email cannot be changed later.
2. Run `pnpm package` and upload the zip as a draft. **Do not publish yet.** This fixes the extension's permanent ID.
3. Fill in the listing and privacy tabs. Use the GitHub address of `docs/privacy.md` as the privacy policy.
   - Single purpose: turn the schedule on screen into calendar events.
   - `activeTab` and `scripting`: read the page the user clicks on. `storage`: remember end times.
   - Reviewers have no hospital login, so give them the typed-shift route and a synthetic demo page.
4. Choose Unlisted and submit.

## Turning on Google sync
1. From the draft's Package tab, copy the public key (one line, without the BEGIN and END lines).
2. In [Google Cloud Console](https://console.cloud.google.com/), make a project and enable the Google Calendar API.
3. Set up the consent screen as External, with these scopes, all starting `https://www.googleapis.com/auth/`:
   - `calendar.app.created`: the default. It makes and manages one calendar.
   - `calendar.calendarlist.readonly` and `calendar.events`: requested only when someone presses "Show my other calendars".

   Note which ones the console calls sensitive. Sensitive scopes show an "unverified app" warning, and limit an unverified app to 100 users, until Google verifies it.
4. Create an OAuth client of type Chrome Extension with the extension's ID.
5. Build:
   ```sh
   S2C_EXTENSION_KEY=... S2C_GOOGLE_CLIENT_ID=... pnpm package
   ```
6. In Testing, only listed test users can sign in and access lapses after 7 days. Move the consent screen to "In production" to avoid that.

The store may reject a `key` field in an uploaded zip. If so, remove it from that build only.

Neither value is a secret, but keep them out of the code. Set them in your terminal as above; the build does not read `.env`. The GitHub release build always has sync off until `release.yml` is given these values.
