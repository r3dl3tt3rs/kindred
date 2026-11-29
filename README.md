# Kindred

A small workout app for friends: pick or build a workout, follow it with a
live timer and rest countdown, and log every set. Installable on a phone from
the browser. Works offline.

**Status: first build.** Everything is stored on your device. Sign-in, the
shared timeline, likes, comments and live workouts come once the Supabase
backend is set up.

## What works now

- **Install it**: open the site on a phone and use "Add to Home Screen".
- **Library**: 876 exercises with images and steps, searchable and filterable
  by muscle, equipment and level.
- **Workouts**: start a starter workout, repeat your last one, or build one as
  you go from the library.
- **Player**: workout clock with pause, one exercise at a time, reps and
  weight steppers, Done set, automatic rest countdown with sound and vibration,
  screen kept awake. Survives the phone locking or the app being closed.
- **History**: past workouts by week, each with its sets, volume and effort.
- **Settings**: kg or lb, default rest, sound and vibration, backup download.

## Run it locally

Any static server works, for example:

    python3 -m http.server 8000

then open http://localhost:8000.

## Tests

    node tools/test.js

Needs Node and Playwright with Chromium.

## Credits

Exercise data and images from
[Free Exercise DB](https://github.com/yuhonas/free-exercise-db), released into
the public domain.
