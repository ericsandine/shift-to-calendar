# Installing

You need a computer (Mac, Windows, Linux or Chromebook) with Chrome 120 or newer. Phones cannot run it. Work computers often block extensions, so use your own.

**This is an early test version.** It has not been tried on a real schedule yet. Check every shift against your schedule before relying on it.

## Install
1. [Download shifts-to-calendar.zip](https://github.com/ericsandine/shift-to-calendar/releases/latest/download/shifts-to-calendar.zip).
2. Unzip it. On Windows, right-click it and choose **Extract All**. On a Mac, double-click it.
3. Move the unzipped folder somewhere permanent, such as Documents. Chrome runs the extension from that folder, so it stops working if you move or delete it.
4. In Chrome, type `chrome://extensions` in the address bar and press Enter.
5. Turn on **Developer mode**, at the top right.
6. Press **Load unpacked** and choose the folder. It is the one with `manifest.json` directly inside.
7. Press the puzzle-piece button next to the address bar, then the pin beside **Shifts to Calendar**.

Developer mode is needed because the extension is not in the Chrome Web Store yet. Leave it on. Chrome may remind you about it from time to time.

## Use it
1. Sign in to your work schedule as usual and open the month you want.
2. Press the **Shifts to Calendar** button.
3. Say when each kind of shift ends. It remembers for next time.
4. Compare the list with your schedule, then download the calendar file.

## Put the file in Google Calendar
1. On a computer, open [Google Calendar](https://calendar.google.com/).
2. Next to **Other calendars**, press **+**, then **Create new calendar**. Call it "Work shifts". A separate calendar is easy to clear if something goes wrong.
3. Press **+** again, then **Import**. Choose the file, pick "Work shifts", and press **Import**.

The file is a one-time copy. It does not follow later schedule changes or remove dropped shifts, and importing again may add duplicates. To start over, delete the "Work shifts" calendar and import into a new one.

Apple Calendar and Outlook can also import the file.

## Update
There are no automatic updates.
1. Download and unzip the new version.
2. Replace the files in your existing folder with the new ones. Keeping the same folder keeps your saved settings.
3. On `chrome://extensions`, press the reload arrow on **Shifts to Calendar**.

## Remove
On `chrome://extensions`, press **Remove**, then delete the folder. Calendar events stay.

## If it reads your schedule wrongly
[Open an issue](https://github.com/ericsandine/shift-to-calendar/issues/new/choose). Issues are public, so **never post a picture of your schedule**, your name, your employee ID, or the name of your hospital or its scheduling software.
