# Persona findings, 2026-11-28

Rook (the breaker) and Mara (the newcomer) from `test-personas.md`, run against merged main (PRs #1 to #7 via #8, then #9 and #10) in Chromium at Android phone size (Pixel 7, 412 px, touch) and Windows laptop size (1366 x 768). Headset data came from the fake Muse 2 in `app/e2e/personas/fake-muse.js`, through the real decode path and engine.

Rerun: `pnpm --dir app build && pnpm --dir app preview`, then `node app/e2e/personas/breaker.cjs phone|laptop [scenario,...]` and `node app/e2e/personas/explore.cjs phone|laptop`. Screenshots and text land in `app/e2e/out/personas/` (git-ignored).

## Fixed in this PR

| # | Who found it | What happened | Fix |
|---|---|---|---|
| 1 | Rook | A malformed address (`#/%E0%A4%A`) threw in the router and the whole app went blank, on every screen, until reload. | Fixed in the merge thread's branch (claude/project-thread-l358zp), merged in here: the router decodes safely and an error boundary catches any screen crash; navigating clears it. A running session keeps going. |
| 2 | Rook, Mara | On a phone the ten-item bottom bar was wider than the screen. The whole page scrolled sideways and labels ran into each other ("ProgramsProgress"). | Same branch: the bar scrolls sideways by itself and keeps the current place in view; the page no longer does. |
| 3 | Rook | Headset switched off on the Get ready screen: 20 s later it still said "Hold still, almost there", with every sensor "usable" and old noise numbers. | The fit check drops its last reading after 2 s of silence and says "The signal stopped", with what to check. Start stays disabled. |
| 4 | Rook | Link dropped mid-session: the signal read "not usable 0/4" while the golden ratio state switched to "Holding". | Engine: a state cannot start while no channel is usable, and one that is on begins its exit dwell. All engine tests pass. |
| 5 | Rook, Mara | Jaw clench, blinks and heavy movement all read "Signal good 4/4" while the picture said "not enough clean signal". | When every sensor touches but most of the window is muscle or movement, the chip reads "Signal noisy 4/4: sit still and relax the jaw". |
| 6 | Rook | Opening an empty, damaged, cut-short or wrong file (a photo) as a recording did nothing visible: the error appeared at the top of Home, off screen. | A plain error appears under the Open button: the file could not be opened, it may be damaged, cut short or a different kind of file. |
| 7 | Rook | Page reloaded, or Android stopped the tab, mid-session: the session vanished. Only recordings older than 2 minutes were kept. | The recording is saved whenever the page is hidden or closing, and every minute. Coming back shows "Your last session was cut short" with a link to History. |
| 8 | Rook | Back from a running session landed on "Nothing is waiting to start". | That screen now says a session is running and returns to it. |
| 9 | Rook | A child's profile could open Settings from the address bar mid-session. | A child's profile starts with the grown-up lock on Settings. A grown-up can switch it off for that child. |
| 10 | Mara | Toasts during dropouts read "no data for 5000 ms; reconnecting" and "reconnect attempt 4 failed: ...", and covered the Start button. | Those go to the console only; the live status line already says "Reconnecting". Plain wording for "gave up", "no device chosen" and "could not be reached". |
| 11 | Mara | Fit check showed up to seven tips per sensor at once, plus "noise level 0.000 uV · muscle -187 dB · seen: muscle, motion, pop". | At most the two most useful tips per sensor. Numbers sit behind a "Numbers" fold. |
| 12 | Mara | Onboarding opened with "confirmed peaks, with their frequency and its uncertainty", "chance level ... same procedure" and "RMSSD", and the headphone page with 32 to 128 Hz and 58 Hz. | Plain words: rhythms, the storm and the sound, golden ratio and octave steps, what random rhythms would score, the pulse sensor. Headphone page without numbers. Duplicate "Does any of this apply?" heading removed. |
| 13 | Mara | Home led with a morning reading and fourteen tag chips before Connect headset. Badges said "off", "idle", "requesting". Subtitle was defensive. | Devices and Start come first, then the morning reading. Badges in plain words, hidden when they repeat the line beside them. Subtitle: "See and hear your own brain and heart rhythms, live." |
| 14 | Mara | Settings put dBFS ceilings, roll-off in Hz and seven smoothing time constants next to the volume. | Master volume stays; the rest of the sound controls and Smoothing fold away. Nothing removed. |
| 15 | Mara | Live screen cell titled "Chance (same procedure)". | "What random rhythms score". |
| 16 | Immersion | Settings said the breath guide "is a guide, not a measurement". Heart readings info said "Frontier. Frontier: ...". | Settings wording without the hedge. Duplicated word removed (that page is an info page, so the grade itself stays). |
| 17 | Mara | The storm had a visible vertical tear through its centre on most frames. | The left-right offset now blends over a wider band (`VIZ_GEOMETRY.SIDE_BLEND`, 0.3 instead of 0.04) so it reads as a lean, not a tear. Not yet seen on a frame with arms after the change. |

## Checked and fine

- Three fast taps on Connect send one command sequence; six fast taps on Quick start open one Get ready screen; repeated Stop presses save one session.
- No Bluetooth (Firefox, Safari, iPhone): a clear note, replay still offered.
- Chooser cancelled, then a failed connect: the app recovers and says so.
- Data stalls without a disconnect: every value goes to "not measured" within 2 s and the watchdog reconnects.
- Link loss and reconnect mid-session: the session carries on and values return.
- Every bad-fit mode (one ear off, flat, railed, off the head) shows the right sensors as not usable, and the picture goes to calm water.
- Unknown routes (`#/programs/nope`, `#/history/missing`, `#/session/x/y/z`) show a sensible screen.
- 2,000-character emoji and right-to-left name: no overflow, no script runs.
- Offline reload after the first visit: the app opens.
- Storage cleared mid-session: Stop still finishes, and a reload returns to onboarding.
- Every Settings control flipped in a row during a live session: the session keeps running and every screen still draws.
- Kid view: a child mashing the screen 40 times opens nothing harmful.
- Profile export with no data works.

## Left open

- Heart readings stay at "Listening: not enough heart signal" with the fake headset's pulse signal. Likely the fake signal (too clean a waveform), not the app; worth a check with a real Muse 2.
- The live screen dims after 30 s even while the signal is bad. With eyes closed the sound carries it, but a newcomer looking at the screen may miss a fit problem. A setting already controls dimming.
- Laptop: the sidebar brand is plain text, not the final COHEREAH logo.
- A reload (not a hidden tab) still loses up to a minute: browsers do not reliably finish a storage write while a page unloads.
