# <img src="src/ui/icons/icon128.png" width="40" alt=""> Shifts to Calendar

A Chrome extension that turns the work schedule on your screen into calendar events. Built first for nurses, whose hospital schedules often have no easy way into a personal calendar.

**[Download](https://github.com/ericsandine/shift-to-calendar/releases/latest/download/shifts-to-calendar.zip)** · **[How to install](docs/install.md)**

**Early test version.** It was built against made-up pages and has not been run on a real signed-in schedule. Check every shift before relying on it.

## How it works

1. Open your schedule and press the extension's button.
2. Confirm when each kind of shift ends. It asks once per kind and remembers.
3. Check the list, then download a calendar file, or sync to Google Calendar if that is set up. Sync lets you pick the calendar, updates shifts that moved, and asks before removing any.

Google sync is off in the download. [Deploying](docs/deploy.md) explains how to turn it on.

## What it looks like
These use made-up shifts.

**Reading a schedule.** It asks once when each kind of shift ends.

![The review screen, asking for end times above a list of the shifts it found](docs/images/review.png)

**Checking Google Calendar.** It shows what would change before changing or removing anything.

![Each shift marked as up to date or changing, with one removal waiting for approval](docs/images/changes.png)

**Something is already there.** It asks instead of adding a duplicate.

![An event at the same time as a shift, with a menu to choose what to do](docs/images/already-there.png)

## Development
```sh
pnpm install
pnpm check      # types, unit tests, build
pnpm e2e        # runs the extension in Chromium
pnpm package    # zip in release/
```

To run your own build, load `dist/` as in the [install guide](docs/install.md).

- [Plan](docs/plan.md)
- [First test session](docs/testing.md)
- [Deploying, and turning on Google sync](docs/deploy.md)
- [Privacy](docs/privacy.md)

## License
[MIT](LICENSE)

An independent project, not affiliated with any scheduling software company, hospital or Google.
