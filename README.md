# xdc store

The code behind [miniapps.chat](https://miniapps.chat), a community-run store for
[webxdc](https://webxdc.org) mini apps: small apps you share in a chat and use together,
in Delta Chat and other messengers that support webxdc.

**Looking for the apps?** They are in [miniapps.chat-data](https://github.com/experintellia/miniapps.chat-data): which
apps are listed, their versions, screenshots and review results. Ask there for another look at your app. This repository
is the store's code, and the place for ideas and problems with the store itself. ([How the two fit together](#app-data))

**Want a store of your own?** [Run your own store](docs/SELF-HOSTING.md) goes from the fork to the finished store, step by step.

> **Status: prototype.** The store works, but nothing here is stable yet.
> Expect things to be renamed, rewritten or thrown away.

The goal is a better experience than the "official" store page,
[webxdc.org/apps](https://webxdc.org/apps/): help people find *good* apps, and show how well
an app uses webxdc (is the editor collaborative? does the game have a shared scoreboard or
multiplayer?).

| Find good apps | See what you get | Know how it works in a chat |
| --- | --- | --- |
| <img src="docs/screenshots/discover.webp" width="260" alt="Discover page with an editor's pick, a poll app, and its screenshot"> | <img src="docs/screenshots/app-page.webp" width="260" alt="App page of MD-Docs with category, size, version and two screenshots of a shared document"> | <img src="docs/screenshots/in-the-chat.webp" width="260" alt="In the chat section of MD-Docs: shared with everyone, and live"> |
| Editor's picks, categories and search. | Screenshots of the app in use, a short tagline, version and size. | App pages say whether an app is shared, live or multiplayer. |

Still planned: user ratings and moderated reviews, a submission pipeline, and an
admin/moderation interface, all self-hostable. See [docs/PLAN.md](docs/PLAN.md) for the rough plan.

> **The listed apps are a handpicked selection** (experintellia's own apps plus many from the
> official collection). They are not a ranking or a recommendation; apps that are missing
> aren't worse, just not added yet.

## Use the store

**In Delta Chat (recommended):** set `https://miniapps.chat/` under
*Settings → Advanced → App Picker URL*. The same address works on Android and iOS, which show the
store page, and on Desktop, which reads the app list (`xdcget-lock.json`) from it.

**In a browser:** open [miniapps.chat](https://miniapps.chat), optionally install it as a web app,
and get the `.xdc` files from there. Desktop opens them directly. On phones, getting a downloaded
file into Delta Chat is much shakier.

## What's in this repo

- `site/`: the store, an installable PWA in plain HTML/JS with no build step. Editor's picks,
  categories, search, app and developer pages, favourites saved on the device (and synced when signed in), and a platform
  test report you can copy.
- `scripts/build_apps.py`: fetches the pinned files, writes
  `site/apps.json` and `site/xdcget-lock.json` (the list Delta Chat Desktop's app picker reads), and tags each app by detected webxdc API usage (a first sketch of
  the tagging idea: it shows an API is called, not that the feature is good).
- `scripts/app_pages.py`: run by the build, writes a small page per app, `site/app/<id>/`, with the app's name, short
  description and icon for link previews in chats. It sends people on to `#app/<id>`. The share buttons use these links.
- **Polished badge**: marks apps that look good and integrate cleanly with webxdc. The criteria and how to
  review an app: [docs/POLISHED.md](docs/POLISHED.md) and [docs/REVIEWING.md](docs/REVIEWING.md). `scripts/check-polished.mjs` runs the automatic checks,
  the reviewer's answers are in `polished/` of the app data.
- `.github/workflows/pages.yml`: builds and deploys `site/` to GitHub Pages on push to `main`.
  `catalog-check.yml` starts it when the app data changed.

- `site/submit/`: app submissions. Developers fill in the guided
  [submit page](site/submit/), which opens a pull request with `catalog/<id>.json` in the data repository.
- `scripts/review/`: checks every submission pull request; the data repository's `submission.yml` runs it
  (unpack, validate, webxdc API use, AI suspiciousness report, AI screenshots) and uploads a review bundle.
  See [docs/SUBMISSIONS.md](docs/SUBMISSIONS.md).
- `server/`: the one small service (Rust + SQLite). Today the review UI: test the app with several chat
  members side by side, read the code, pick screenshots, approve and merge. Login, ratings and reviews
  come next. See [docs/SERVER.md](docs/SERVER.md) and the plan in issue #24.

What works where, what we found in the Delta Chat sources and what still needs testing on
real phones: [docs/delta-chat-xdc-handling.md](docs/delta-chat-xdc-handling.md).

## Run locally

```sh
git clone https://github.com/experintellia/miniapps.chat-data data   # or the data of your own store
pip install pillow   # optional: small icons for the lists, so they load faster
python3 scripts/build_apps.py
python3 -m http.server -d site 8000
```

Open http://localhost:8000. Service workers need `localhost` or HTTPS.

## Update an app

New releases don't reach the store by themselves:

```sh
python3 scripts/pin_apps.py --check    # which apps have a newer release?
python3 scripts/pin_apps.py md-docs    # move this app to its newest release
python3 scripts/pin_apps.py            # pin apps newly added to catalog.json
```

The changes are in `data/`. Try the new version, then commit the changed `pins.json` in a pull request to the
data repository. If a download no longer
matches its checksum, the build tries the other links and the store's own previous copy. If none
matches, it leaves the app out and prints a warning. `pinned/<app id>.xdc` holds files that have no
lasting download address. Set `GITHUB_TOKEN` to avoid API rate limits.

A pin also records the app's licence at that version, from the licence file in the `.xdc` or the source
repository: the [SPDX](https://spdx.org/licenses/) id in `pins.json` and the text in `licenses/<app id>.txt`.
App pages show both and link to the source code of the listed version, if the release is in the app's own
repository. If a move changes the licence, the script says so; read the new text before you merge. If the
licence can't be looked up, the pin doesn't move. `license` in `catalog.json` wins over the detected id, for
apps whose README names more than one licence. To read the licences of the pinned versions again, for example
when a host couldn't be reached: `python3 scripts/pin_apps.py --licenses [app id ...]`.

## App data

What the store lists is in a repository of its own, so that a pull request for an app can never change the
store's code. Its README says what is where: `catalog.json`, `pins.json`, `reviews.json`, `catalog/`, `pinned/`,
`licenses/`, `polished/` and `screenshots/`, plus a `store.json` with `{ "format": 1 }` and, if the
store has its own icon, an `icon.png`. All scripts look for a
checkout of it in `data/` (ignored by git), or in the folder named by the environment variable `STORE_DATA`.

The Pages workflow gets it from the repository named by the repository variable `DATA_REPO`, for example
`experintellia/miniapps.chat-data`, and fails without that variable. `.github/workflows/catalog-check.yml` looks once an
hour whether the data changed and deploys the store if so. If the data is on a Forgejo server, `DATA_SERVER_URL` names it
([how](docs/SELF-HOSTING.md#data-on-forgejo)).

The build treats the data as untrusted: it stops at symbolic links, odd names and anything but pictures in
`screenshots/`. `python3 scripts/check_data.py` checks that the data fits together (pins, licences, badges,
review results).

## GitHub Pages

In the repo settings, set *Pages → Build and deployment → Source* to **GitHub Actions**, and
the repository variable `DATA_REPO` to your [data repository](#app-data). After that every push to `main` deploys to GitHub Pages. experintellia's store
is at <https://miniapps.chat>.

A fork is served at `https://<owner>.github.io/<repo>/` unless you set your own domain under
*Pages → Custom domain*. After changing the domain or renaming the repo, re-run the Pages workflow:
the app list for Delta Chat Desktop contains full download addresses, which are written at deploy time.

### Store name

Set the repository variable `STORE_NAME` (*Settings → Secrets and variables → Actions → Variables*)
to your store's name. The deploy puts it into the page title, the installed web app, the about
page and the link previews of apps. Forks don't copy variables, so each one chooses its own name; without one the store is called
"xdc store". Re-run the Pages workflow after changing it. The server uses the store's domain as its name; set
`XDCSTORE_NAME` there if yours is called something else.

### Imprint (Impressum)

The store shows an imprint link (footer and Profile → More), but no name or address is in the code:
a fork would otherwise show someone else's details. The deploy writes `site/operator.json` from these
repository variables (*Settings → Secrets and variables → Actions → Variables*). Set either the first
one, or the operator fields:

| Variable | What |
| --- | --- |
| `STORE_IMPRINT_URL` | Link to an imprint elsewhere, e.g. on your own website (https). It should say that it also covers this store. |
| `STORE_OPERATOR_NAME` | Person or organisation responsible for the store |
| `STORE_OPERATOR_ADDRESS` | Full postal address (no PO box), lines separated by `\n` |
| `STORE_OPERATOR_EMAIL` | Contact email |
| `STORE_OPERATOR_PHONE` | Optional: a second quick way to reach you |
| `STORE_REPORT_EMAIL` | Address for the store's "Report a problem" page (copyright, trademarks, privacy, harmful apps) and the contact in its terms of use. Without it, `STORE_DMCA_EMAIL` or else `STORE_OPERATOR_EMAIL` is used. |
| `STORE_CONTACT_LANGUAGES` | Languages people can write to you in, e.g. `English or German`; shown in the terms of use |
| `STORE_DMCA_EMAIL` | Address for copyright (DMCA) notices; used for all reports if `STORE_REPORT_EMAIL` is empty |
| `STORE_DMCA_URL` | Link to a copyright policy elsewhere (https); the report page links to it |
| `STORE_DOWNLOADS_URL` | Only with the store's service: its address (https), to [count downloads](docs/SERVER.md#download-counts). The privacy policy then says so |
| `STORE_SERVICE_HOST` | Only with the store's service: the company that hosts it and its country, for the privacy policy; required with `STORE_DOWNLOADS_URL` |
| `STORE_AI_PROVIDER` | Only with AI checks of submissions: the company that runs the model and its country, for the privacy policy |

They end up on the public site, so they are variables, not secrets. Forks don't copy them: with none
set, the store shows no imprint link and no way to report a problem. `STORE_IMPRINT_URL` alone doesn't give people a way
to report: that needs one of the email addresses. Re-run the Pages workflow after changing them.

### Reports and terms of use

*Report a problem* (footer, Profile and every app page) prepares an email to the address above; the
store has no server that could receive a form. How to answer reports, and what to write to a developer
whose app you remove: [docs/REPORTS.md](docs/REPORTS.md). The terms of use are part of `site/index.html`.
If you run your own store, read them and change what doesn't fit: they are promises you make.

## Tests

End-to-end tests (Playwright) check the main flows of the store page: Discover, app details,
Back navigation and scroll positions, Escape, tabs, categories, search, favourites, editions,
developer pages and how the Get link behaves in the browser, the installed iOS app and Delta
Chat's picker. They run against `site/` with a fixed catalog (`tests/fixtures/apps.json`), so
no build or network is needed.
`tests/a11y.spec.mjs` checks accessibility: axe-core on every screen, and where the keyboard focus goes.

```sh
npm ci
npx playwright install chromium
npm test
```

Unit tests for the submission checks: `npm run test:unit`. The service: `cd server && cargo test`; the
service end to end: `XDCSTORE_BIN=server/target/debug/xdcstore npx playwright test tests/review-ui.spec.mjs tests/downloads-service.spec.mjs`.

CI runs them on every pull request and on pushes to `main`.

## Licence

The code is licensed under the [GNU Affero General Public License, version 3](LICENSE) (`AGPL-3.0-only`). You may use,
change and share it. If you pass on a changed version, or let people use it over a network, you have to offer them its
source code under the same licence. To contribute, see [CONTRIBUTING.md](CONTRIBUTING.md).

This doesn't cover the apps in the store, which have their own licences, the logos of the messengers in `site/messengers/`,
which belong to their projects, or the [Material icons](https://github.com/google/material-design-icons) (Apache-2.0).
