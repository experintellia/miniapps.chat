<!-- Generated from site/polished.json by `python3 scripts/polished.py docs`. Edit that file, not this one. -->
# The Polished badge

Polished marks apps that look good **and** integrate cleanly with webxdc. An app gets it when it meets
every criterion below that applies to it. Bonus points are never required. Apps without the badge are
simply normal apps, and updates keep the badge by default.

Want to know what is missing for your app? See [how the apps did](https://github.com/experintellia/miniapps.chat-data/blob/main/APP-REVIEWS.md).

## webxdc basics: checked automatically where possible, otherwise by a reviewer

- **Works offline**: Loads and is usable with no network access. No scripts, fonts or images from other servers.
- **Shares state properly**: An app that is meant to be shared sends updates and replays past ones, so people who join later see the same state. *(if it applies)*
- **Knows who you are**: Where it shows people, it uses the name from the messenger instead of asking for one. *(if it applies)*
- **Dark mode**: Follows the device's dark mode, is dark anyway, or has a dark theme in its settings. Games don't need one. *(if it applies)*
- **Phone width**: No sideways scrolling at 360 px, and a proper viewport meta tag.
- **Complete manifest**: manifest.toml has a name and a source_code_url, and the app has an icon.
- **Small enough**: Up to 5 MB passes automatically. For bigger apps a reviewer decides whether the size makes sense for what the app does.

## In the chat: checked by a reviewer

- **Does what you'd expect in a chat**: Going by the type of app and how it presents itself, the chat integration you'd expect is there and works between members. Tools that make sense alone don't need any. *(if it applies)*
- **No big bugs in state sync**: Everyone ends up with the same state. No changes get lost when two people edit at once or one was offline, nothing is applied twice, and reopening the app or joining late gives the same result. *(if it applies)*
- **Clear about who sees what**: Synced data goes to the whole chat, so the app says so before you enter something private. Sharing secrets can be the point of an app, but then it has to state that clearly. *(if it applies)*
- **Doesn't spam the chat**: Leaves only lines in the chat that the others want to know, like "game over", not one for every move. Several messages in a row from one person's app count as one, because Delta Chat shows only the last, so ticking off a list is fine. An app may post each entry when the entry itself is the news, like a baby tracker saying the baby was just fed, or a dice roll. "Your turn" is fine when it only notifies the player whose turn it is. *(if it applies)*

What to expect depends on the app. Some examples:

| Kind of app | Expected in the chat |
| --- | --- |
| Game with a score | Highscore shared with the chat |
| Turn-based game for several players, like chess | Playable against other people in the chat |
| Editor (text, whiteboard, spreadsheet) | Content synced with the other people in the chat; realtime is a bonus |
| Lists, calendar, planning | Everyone sees and edits the same entries |
| Wiki or other app with many pages, when it posts about one of them | Tapping the message opens that page, because it is hard to find by hand |
| Poll or decision app | Everyone votes in the same poll and sees the result |
| Solo tool, like a unit converter | Nothing |

## Design and use: checked by a reviewer

- **Works right away**: Send it to a chat, open it and it works, with no special steps first. A "Before you start" note in the store normally rules the badge out; a reviewer can make an exception when the step makes sense for what the app does.
- **Good on a phone**: Works one-handed and fits the whole upright screen. Nothing is cut off at the bottom or hidden by the keyboard or notch.
- **Works on Android, iOS and desktop**: With touch as well as mouse and keyboard.
- **Readable**: Body text of at least 14 px, with enough contrast in light and dark.
- **Easy to tap**: Touch targets of at least 44 px.
- **Clear first screen**: You understand what to do without a manual.
- **Nothing broken or unfinished**: No placeholder screens, debug output or console errors in normal use.
- **Keeps your data**: Reloading or reopening the app keeps your state.

## Bonus points: nice to have, not expected

- **Chat messages open the right place**: In apps with several pages or views, like a wiki or a calendar, tapping a chat message opens what it is about. A to-do list or a highscore doesn't need this. [How to do it: href in sendUpdate()](https://webxdc.org/docs/spec/sendUpdate.html)
- **Hard to wreck for everyone**: "Clear all" or "New game" asks for confirmation or can be undone.
- **Stays fast after long use**: Still opens quickly after hundreds of changes.
- **Basic accessibility**: Buttons have labels, and color is never the only signal.

## Reviewing an app

For a submission or an update, fill in the checklist in the [review page](SUBMISSIONS.md#polished-badge). For an app
that is already in the store:

```sh
node scripts/check-polished.mjs my-app.xdc --write   # or an app id, after scripts/build_apps.py
```

This runs the automatic checks and starts the record `polished/<app id>.json` (the file name without `.xdc`,
so name the file like the app's id in the store). Then use the app with two members, fill in the rest and commit
the file in the data repository. The build reads it and awards the badge once nothing is open. The answers:

| Answer | Meaning |
| --- | --- |
| `"auto"` | passed the automatic check |
| `"reviewer"` | a reviewer confirmed it, also when the automatic check was wrong or unsure |
| `"skip"` | doesn't apply to this app (only where it says "if it applies") |
| `"no"` | not met; tell the developer what to fix |
| `null` | not checked yet |

`note` is the app's "Before you start" note at the time of the review. When someone adds or changes the note,
the badge pauses until the command has run again and a reviewer has answered "Works right away".

An update doesn't need a new record. Running the command again for a new version starts the review over.
To take a badge away, delete the file or set a criterion to `"no"`.

How to test an app and how to tell the developer what is missing: [REVIEWING.md](REVIEWING.md).
