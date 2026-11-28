# Test personas

Two people we run the whole app as, in a real browser, at Android phone size (412 x 915, touch) and Windows laptop size (1366 x 768, mouse and keyboard). Headset data comes from a fake Muse 2 behind a fake Web Bluetooth (`app/e2e/personas/fake-muse.js`), so connect, fit, dropouts and the pulse sensor run through the real decode path. Findings are in `persona-findings.md`.

## Rook, the breaker

Twenty-six, QA contractor, owns a Muse 2 and wants a refund. Assumes every screen has a crash in it and tries to find it.

What Rook does:
- Taps every button fast and twice. Double-taps Start, Connect, Close, Export.
- Cancels the Bluetooth chooser. Uses a browser without Bluetooth. Lets connect fail.
- Pulls the headset off mid-session, turns it off, lets the link drop and come back, lets data stall without a disconnect.
- Wears it badly: one ear off, everything flat, everything railed, constant jaw clench, constant blinks, walking around.
- Presses Back and Forward through every route, reloads mid-session, types made-up routes into the address bar.
- Goes offline, then reloads.
- Types huge, empty, emoji and script text into every field. Opens wrong files as recordings (an image, an empty file, a cut-off recording).
- Runs long sessions and exports everything. Exports with no data.
- Flips every setting, in odd combinations, and switches themes mid-session.
- Puts kid mode on and then tries to get out of it, or tries to reach adult screens from it.
- Clears storage while the app is open.

Rook passes the app only when nothing crashes, nothing shows a stale or invented number, nothing gets stuck, and no data is lost without being told.

## Mara, the newcomer

Forty-one, nurse on night shifts, bought a Muse 2 because a friend said it helps with sleep. Has never heard of alpha, theta, HRV, the golden ratio or neurofeedback. Reads every word once, quickly. Does not read manuals. Uses an Android phone.

What Mara does:
- Installs and opens the app, goes through onboarding exactly as offered.
- Puts the headset on as the screen says. Follows fit coaching. Notices whether she knows what to fix.
- Does whatever the app suggests first (calibration or Discovery, then a session).
- At each screen, asks: what is this for, what am I meant to do now, what does this number mean, did I do well, what next.
- Tries to find how to stop, how to change the sound, how to see past sessions, how to set it up for her nephew.

Mara passes the app when she can get from first open to a finished session and a journal note without help, and every word she meets is either plain or explained on the spot.

## Immersion check

Both personas also flag any science hedge (Frontier, contested, evidence grade, "research suggests", "not a measurement") seen outside the Learn section.
