# Taskbook - installing the Mac app

This build is **not signed by Apple**, so macOS blocks it the first time and
you allow it by hand, once. After that it opens like any other app.

## Install

1. Download the .dmg for your Mac's chip (Apple menu -> **About This Mac**
   shows it): **Taskbook-…-arm64.dmg** for Apple Silicon (M1 and later),
   **Taskbook-…-x64.dmg** for Intel. Open it and drag **Taskbook** into
   **Applications**. Run it from Applications, not from the mounted .dmg
   (open at login and notifications need a stable location).
2. Double-click Taskbook. macOS refuses to open it - that is expected.
3. Open **System Settings -> Privacy & Security**, scroll to **Security**. There
   is a line saying _"Taskbook was blocked…"_ with **Open Anyway**. Click it.
4. Double-click Taskbook again and confirm **Open**.

Faster, with Terminal:

```
xattr -dr com.apple.quarantine /Applications/Taskbook.app
```

## What to expect

- Works on Apple Silicon and Intel Macs, one build for each. Updates fetch
  the one for your Mac.
- Runs **entirely on your Mac**: no account, nothing uploaded. Your data is in
  `~/Library/Application Support/Taskbook/taskbook.sqlite`, daily JSON
  snapshots in `backups/` next to it.
- **Closing the window does not quit.** Taskbook stays in the menu bar (the
  notebook icon, with today's count next to it) so reminders still fire.
  Clicking the icon opens **Mini Today**: the day's tasks (overdue, today,
  and tomorrow when the day is light), checkboxes to finish them, and quick
  add; click a task to open it in the window, Esc or a click elsewhere
  closes it. Right-click the icon (or use the popover's "..." button) for
  the menu: Open Taskbook, Quick Add and Quit. Worth a check: with the
  window closed (no Dock icon), clicking the menu-bar icon must not bring
  up a Dock icon or a Cmd-Tab entry. Clicking the Dock icon
  brings the window back. **Cmd+Q** or **Quit Taskbook** really quits.
- The app also answers at <http://127.0.0.1:5291> while it runs: the same app
  in a browser, and the MCP endpoint at `/mcp` (set it up in Settings -> MCP).
  Only this Mac can reach that address. Only one Taskbook can run at a time;
  if something else holds port 5291 the app says so and quits.

## Notifications

- The first notification may arrive silently in Notification Center. Open
  **System Settings -> Notifications -> Taskbook**, turn on **Allow
  notifications** and choose **Banners** or **Alerts**.
- Clicking a notification brings the window up and opens the task.
- Focus / Do Not Disturb hides banners; the in-app bell still has them all.
- Because the app is ad-hoc signed, a **new version may count as a new app**
  for macOS: if notifications stop after an update, check that setting again.

## Updates

- New versions are published as GitHub releases. Taskbook checks for one
  about 30 seconds after it starts and then every 6 hours, and posts a
  notification once when it finds a new version.
- When a new version is out, the sidebar shows **Update to X.Y.Z** with an
  arrow on a green circle. Click it: Taskbook downloads the update (the
  button shows the progress), checks it against GitHub's checksum, then
  shows a restart icon and asks whether to restart now. **Restart Now**
  replaces the app in Applications and opens the new version; **Later**
  keeps the restart button for when you are ready. Your data is not touched.
- If the download fails the button turns red and says so (hover for why):
  click to try again, or use the arrow next to it to download in your
  browser.
- **Taskbook -> Check for Updates…** (or the same line in the menu-bar menu)
  checks right away; the same line then reads **Update to Taskbook
  X.Y.Z** / **Restart to Update to X.Y.Z** and does the same steps.
- If Taskbook cannot replace itself (opened straight from the `.dmg`, or kept
  in a folder it cannot write to) the button opens the `.dmg` in your
  browser: quit Taskbook, open it and drag Taskbook into Applications,
  replacing the old one.
- The check only asks GitHub for the latest release; nothing about you or
  your tasks is sent.

## Open at login

- Settings -> **Open at login** registers Taskbook as a login item
  (System Settings -> General -> **Login Items**). macOS shows a "Login item
  added" notice the first time.
- If you move the app after turning it on, turn the setting off and on again.
- Removing Taskbook from Login Items in System Settings sticks: at its next
  start Taskbook turns its own toggle off to match.

## Uninstalling

Quit Taskbook from the menu-bar icon, drag it from Applications to the Bin,
and delete `~/Library/Application Support/Taskbook` if you want the data gone
too. Remove it from Login Items if you had turned that on.
