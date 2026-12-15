# Taskbook - installing the Mac app

This build is **not signed by Apple**, so macOS blocks it the first time and
you allow it by hand, once. After that it opens like any other app.

## Install

1. Open **Taskbook-…-universal.dmg** and drag **Taskbook** into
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

- Works on Apple Silicon and Intel Macs (one universal app).
- Runs **entirely on your Mac**: no account, nothing uploaded. Your data is in
  `~/Library/Application Support/Taskbook/taskbook.sqlite`, daily JSON
  snapshots in `backups/` next to it.
- **Closing the window does not quit.** Taskbook stays in the menu bar (the
  notebook icon, with today's count next to it) so reminders still fire.
  The menu has Open Taskbook, Quick Add and Quit. Clicking the Dock icon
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
- **Taskbook -> Check for Updates…** (or the same line in the menu-bar menu)
  checks right away. When a new version is out the line reads **Install
  Taskbook X.Y.Z…**: **Install and Restart** downloads it (the menu shows the
  progress), checks it against GitHub's checksum, replaces the app in
  Applications and opens the new version. Your data is not touched.
- If Taskbook cannot replace itself (opened straight from the `.dmg`, or kept
  in a folder it cannot write to) the line reads **Download Taskbook
  X.Y.Z…** and opens the `.dmg` in your browser: quit Taskbook, open it and
  drag Taskbook into Applications, replacing the old one.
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
