# taskbook:// links

The Mac app opens `taskbook://` links, so other apps, launchers, Shortcuts
and browser bookmarks can add a task or jump into Taskbook. The scheme is
registered when the app is installed (its Info.plist names it); the first
launch also makes Taskbook the default handler. A development run or a test
copy (`TASKBOOK_DATA_DIR` or `TASKBOOK_PORT` set) never registers itself, so
it does not take links away from the installed app.

A link works whether Taskbook is running, sitting in the menu bar, or not
started at all: a link that launches the app opens straight where it points.

## Routes

| Link                                  | What it does                                                                                                                          |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `taskbook://add?text=<line>`          | Shows the window with quick add open and the line filled in. The preview shows what was understood; Enter saves it, Escape clears it. |
| `taskbook://add?text=<line>&silent=1` | Saves the task at once, without a window, and shows a notification "Added: <title>" that opens the task when clicked.                 |
| `taskbook://add`                      | Quick add, empty.                                                                                                                     |
| `taskbook://task/<id>`                | Opens the task's panel (the full task id, as in `?task=<id>`).                                                                        |
| `taskbook://today`                    | The Today view.                                                                                                                       |
| `taskbook://search?q=<query>`         | The command palette with the query typed in.                                                                                          |

- `<line>` is a quick-add line, URL-encoded: the same parser as the quick-add
  box, so `@name`, `#project`, `/stage`, dates, times, repeats and links all
  work (`Send deck @jess #alpha tomorrow 15:00`).
- One link is one task. Line breaks in `text` become spaces.
- `text` (and `q`) may be up to 1000 characters. A longer one is refused, not
  cut: a silent add says so in a notification.
- `silent` counts as on for any value but `0`, `false`, `no` and `off`.
- A silent add that cannot be saved (nothing left for a title, say) shows a
  notification with the reason; clicking it opens quick add with the line.
- Route names are case-insensitive; `taskbook:today` and `taskbook:///today`
  work too. Unknown routes are ignored and logged.

In a browser (`pnpm dev`, or the host on its own) the same works as URLs on
the app: `/?quickadd=1&text=<line>` and `/?search=<query>`.

## Safety

A silent add saves whatever the link says, and any web page can try to open
a `taskbook://` link. The browser asks before it opens Taskbook; if you tick
"Always allow" for a site, that site can add tasks without asking again. So:

- Only "always allow" sites you trust, never one you just landed on.
- Use links without `silent=1` in bookmarklets and on web pages: quick add
  shows the line and nothing is saved until you press Enter.
- Every silent add shows its "Added:" notification, so nothing is added
  unseen.

## Try it

```bash
open 'taskbook://today'
open 'taskbook://add?text=Call%20Maya%20tomorrow%2010am'
open 'taskbook://add?silent=1&text=Water%20the%20plants%20every%20monday'
open 'taskbook://search?q=deck'
```

## Raycast script command

Save as `add-to-taskbook.sh` in your Raycast script commands folder and make
it executable (`chmod +x`). The text is encoded by macOS's own JavaScript, so
nothing needs installing.

```bash
#!/bin/bash

# @raycast.schemaVersion 1
# @raycast.title Add to Taskbook
# @raycast.mode silent
# @raycast.packageName Taskbook
# @raycast.argument1 { "type": "text", "placeholder": "Task" }

text=$(osascript -l JavaScript -e 'function run(argv) { return encodeURIComponent(argv[0]) }' "$1")
open "taskbook://add?silent=1&text=$text"
```

Drop `silent=1&` to see the preview and confirm with Enter instead.

## Alfred workflow

1. New blank workflow; add **Inputs > Keyword** (keyword `tb`, "Argument
   Required").
2. Connect it to **Actions > Open URL** with the URL
   `taskbook://add?silent=1&text={query}`. Alfred encodes `{query}` itself.

## macOS Shortcuts

1. **Ask for Input** (Text, prompt "Task"), or **Receive** text from the
   Share Sheet.
2. **URL Encode** the provided input.
3. **Text**: `taskbook://add?silent=1&text=` followed by the URL Encoded Text
   variable.
4. **Open URLs** with that text.

Give it a keyboard shortcut in the shortcut's details, or add it to the menu
bar. Without `silent=1` it opens quick add for a look first.

## Browser bookmarklet

Make a bookmark with this as its address. Clicking it sends the page's title
and address to quick add (the browser asks once whether to open Taskbook):

```
javascript:void(location.href='taskbook://add?text='+encodeURIComponent(document.title+' '+location.href))
```

The address becomes the task's link. A page title may contain `#` or `@`,
which quick add reads as a project or a person: this version shows the
preview first, so check it before Enter. To save without a look, use
`taskbook://add?silent=1&text=` instead.

## For developers

- The routes are read by `parseDeepLink` in
  `apps/desktop/electron/logic.ts` (pure, tested in `deepLink.test.ts`) and
  carried out in `main.ts` (`open-url`; links that arrive before the host is
  up wait for it).
- In a page that is up, the app dispatches cancelable window events the web
  app handles (`apps/web/src/lib/hostBridge.ts`): `taskbook:quick-add`
  (`detail.text`), `taskbook:search` (`detail.query`) and
  `taskbook:navigate` (`detail.path`). Otherwise it loads
  `/?quickadd=1&text=`, `/?search=` or the path. A task link goes through the
  host's `openTask`, as a notification click does.
- A silent add is the host's quick add (`Store.quickAdd`, actor `user`).
- The line is cleaned by core's `quickAddLinkText` (one line, at most
  `QUICK_ADD_LINK_MAX` characters) on both sides.
