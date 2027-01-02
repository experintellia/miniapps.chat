# Plan

What this project is for, what works, and what is left. Details and discussion are in the
[issues](https://github.com/experintellia/miniapps.chat/issues).

## Why

The official picker (webxdc.org/apps) sorts by recently added. There are many apps, and from a description alone you can't
tell which ones are good. Weak apps disappoint people and make mini apps as a whole look worse, especially to new users.
Delta Chat lets people set their own app picker address, so anyone can run a store with other criteria. This is one.

It started from the forum thread
[Quality measure in mini app picker](https://forum.delta.chat/t/quality-measure-in-mini-app-picker/5586).

## Principles

- **Static first.** Everything people read is plain files, so browsing works without the service. One small program does the rest.
- **Self-hostable.** A store has its own catalog, rules, ratings and moderation. Nothing is tied to one domain or AI provider.
- **A person decides.** New apps, updates, reviews and removals are decided by people. Checks and AI only advise.
- **Updates are reviewed too**, because an attack usually comes as an update of an app that was clean before.
- **Flags for reviewers stay with reviewers.** Attempted network access, large storage and the like are no public badges: an app with
  such a problem shouldn't reach people at all.
- **Download counts are a rough signal.** Exact numbers are never public, at most a ranking or groups such as "popular". The app's own
  developer may see them. Only our own server counts, without saving addresses or accounts. Release counters of GitHub or
  Codeberg say little, because stores fetch a file once and pass it on.
- **No rankings without data.** App lists carry no numbers, so that they don't look like charts.
- **No profile pictures**, for anyone. They are harder to moderate than names and distract from the content.
- **Working alone is not the same as working offline.** Offline is normal for webxdc; "solo" says that an app is useful without others.

## Works today

- The store in Delta Chat's app picker on iOS and desktop (not tried on an Android phone yet), in the browser and as a web app, with categories, search, editor's picks and developer pages.
- What an app does in a chat, [the Polished badge](POLISHED.md) and public
  [review results](https://github.com/experintellia/miniapps.chat-data/blob/main/APP-REVIEWS.md).
- Sign-in with Delta Chat or the Fediverse, star ratings, moderated reviews, favourites and your own app lists on all devices
  ([SERVER.md](SERVER.md)).
- Daily check for new releases, each reviewed before it is listed ([SUBMISSIONS.md](SUBMISSIONS.md#updates)).
- Problem reports by email ([REPORTS.md](REPORTS.md)) and download counts for reviewers and the app's developer.
- Pages where developers claim their apps and follow versions, ratings and submissions ([SERVER.md](SERVER.md#developer-pages)).
- Built, but not open to everyone yet: sending in an app.

## Next

- Open submissions to everyone.
- Review results as feedback to the developer who claimed the app, not only as a public list.
- Spam: weigh ratings ([#118](https://github.com/experintellia/miniapps.chat/issues/118)).
- App reports on the team pages instead of by email ([#122](https://github.com/experintellia/miniapps.chat/issues/122)).
- App data on a Forgejo server: built, and waiting for a store that tries it
  ([#121](https://github.com/experintellia/miniapps.chat/issues/121)).

## Ideas for later

- **More in the personal store address** ([#119](https://github.com/experintellia/miniapps.chat/issues/119)): one address per
  device. So far it [shows your favourites and app lists](SERVER.md#personal-store-address).
- **A link for each app list** that opens a small store with just its apps, for example for children or grandparents.
- **Collections**, such as "Best for families" or "Party games", a short "Best of webxdc" for newcomers, and lists people can share.
- **Charts**: most downloaded this month, overall and per category.
- **Sorting and filters** by rating, last update and tags, and **known bugs** with a short note, which say more than a score.
- **Tell developers** when their app was reviewed or has a problem.
- **Federation**: take over approved lists from other stores that you trust, and comments from the Fediverse, always through your own moderation.
- **Trust levels**: mark features that a reviewer has confirmed, and let a store skip reviewing updates of developers it trusts.
- **Developer profiles** with a display name and a few words. Developers can set a website and a donation link already.
- **Blocking accounts** ([#133](https://github.com/experintellia/miniapps.chat/issues/133)) and app data on GitLab
  ([#126](https://github.com/experintellia/miniapps.chat/issues/126)), if somebody needs them.
- **Reproducible builds**: rebuild an app from its source, compare the checksum, and sign the catalog.

## Open questions

- Delta Chat's Android picker passes every request through its core and repeats it as a GET (read in the source, not tried). So
  signing in and rating don't work there, and the store says so. On iPhones signing in works with a typed code. A personal store address shows your favourites and lists on Android and desktop.
- How do we tell real people from throwaway accounts? A new Delta Chat profile takes seconds.
- Which changes do we want in Delta Chat itself? See
  [the list](delta-chat-xdc-handling.md#what-would-help-in-delta-chat).
