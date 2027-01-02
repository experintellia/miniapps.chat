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

People can sign in with Delta Chat or a Fediverse account to rate and review apps, to sync their favourites and to make app lists. Every
release of an app is reviewed before it reaches the store. Sending in an app is built, but not open to everyone yet.
What else is planned: [docs/PLAN.md](docs/PLAN.md).

> **Every app is reviewed before it is listed.** That is not a ranking or a recommendation, and
> apps that are missing aren't worse, just not added yet.

## Use the store

**In Delta Chat (recommended):** set `https://miniapps.chat/` under
*Settings → Advanced → App Picker URL*. The same address works on Android and iOS, which show the
store page, and on Desktop, which reads the app list (`xdcget-lock.json`) from it.

**In a browser:** open [miniapps.chat](https://miniapps.chat), optionally install it as a web app,
and get the `.xdc` files from there. Desktop opens them directly. On phones, getting a downloaded
file into Delta Chat is much shakier.

## What's in this repo

| Folder | What |
| --- | --- |
| `site/` | the store: an installable web app in plain HTML and JavaScript, without a build step. `site/submit/` is the page to submit an app. |
| `scripts/` | the build (`build_apps.py` and what it uses), and tools for the app data |
| `scripts/review/` | the checks of submissions and updates, the daily look for new releases, the import from the official collection |
| `server/` | the service (Rust and SQLite): sign-in, ratings, reviews, moderation, app review, download counts. The store also works without it. |
| `loginbot/` | the bot for signing in with Delta Chat |
| `tests/` | see [Tests](#tests) |
| `.github/workflows/` | deploys the site (`pages.yml`, and `catalog-check.yml` when the app data changed) and the service (`service-image.yml`), builds the bot's image, runs the tests |

## Documentation

| I want to | Read |
| --- | --- |
| run my own store | [SELF-HOSTING.md](docs/SELF-HOSTING.md) |
| look after a store day to day: updates, reviews, reports, deploys | [RUNNING.md](docs/RUNNING.md) |
| submit an app, or know the rules and what happens to a submission | [SUBMISSIONS.md](docs/SUBMISSIONS.md) |
| get the Polished badge, or test an app for it | [POLISHED.md](docs/POLISHED.md), [REVIEWING.md](docs/REVIEWING.md) |
| set up or change the service | [SERVER.md](docs/SERVER.md), [loginbot/README.md](loginbot/README.md) |
| handle a report or a request about personal data | [REPORTS.md](docs/REPORTS.md), [PRIVACY.md](docs/PRIVACY.md) |
| know how apps get into Delta Chat on each platform | [delta-chat-xdc-handling.md](docs/delta-chat-xdc-handling.md) |
| report a security problem | [SECURITY.md](SECURITY.md) |

## Run locally

```sh
git clone https://github.com/experintellia/miniapps.chat-data data   # or the data of your own store
pip install pillow   # optional: small icons for the lists, so they load faster
python3 scripts/build_apps.py
python3 -m http.server -d site 8000
```

Open http://localhost:8000. Service workers need `localhost` or HTTPS.

## Update an app

The data repository looks for new releases once a day and opens a pull request for each
([how](docs/SUBMISSIONS.md#updates)). To move an app by hand, or to pin one that you added to `catalog.json`:

```sh
python3 scripts/pin_apps.py --check    # which apps have a newer release?
python3 scripts/pin_apps.py md-docs    # move this app to its newest release
python3 scripts/pin_apps.py            # pin apps newly added to catalog.json
```

Try the new version, then commit the changes in `data/` in a pull request to the data repository. Set `GITHUB_TOKEN` to
avoid API rate limits.

- **Pins:** the build only ships a file that matches its pinned checksum. If none of the download links has it anymore, an app
  from `catalog.json` uses the store's own previous copy. Otherwise the app is left out with a warning.
- **Licences:** a pin also records the app's licence, as an [SPDX](https://spdx.org/licenses/) id in `pins.json` and as text in
  `licenses/<app id>.txt`. If a new version changes it, the script says so; read the new text before you merge. If the licence
  can't be looked up, for example because the host doesn't answer, the pin doesn't move. An app without a licence file is pinned all the same, so
  check that yourself. `license` in `catalog.json` wins over the detected id. To read the licences of the
  pinned versions again: `python3 scripts/pin_apps.py --licenses [app id ...]`.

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

They end up on the public site, so they are variables, not secrets. Forks don't copy them: with none
set, the store shows no imprint link and no way to report a problem. `STORE_IMPRINT_URL` alone doesn't give people a way
to report: that needs one of the email addresses. Re-run the Pages workflow after changing them.

### Service and submissions

These variables switch on parts of the store that need more than the static site, together with what the privacy policy
says about them. Read [PRIVACY.md](docs/PRIVACY.md) first.

| Variable | What |
| --- | --- |
| `STORE_SERVICE_URL` | Address (https) of the [service](docs/SERVER.md). Turns on sign-in, ratings, reviews, synced favourites and app lists |
| `STORE_DOWNLOADS_URL` | The same address, to [count downloads](docs/SERVER.md#download-counts) |
| `STORE_SERVICE_HOST` | The company that hosts the service and its country; required with the two above |
| `SUBMISSIONS_OPEN` | `true` publishes the submit page |
| `STORE_AI_PROVIDER` | With AI checks of submissions: the company that runs the model and its country |

`DEPLOY_HOST` and the other variables that deploy the service are in [SERVER.md](docs/SERVER.md#container-image), those for the
checks of submissions in [SUBMISSIONS.md](docs/SUBMISSIONS.md#ai-provider).

### Reports and terms of use

*Report a problem* (footer, Profile and every app page) prepares an email to the address above; nothing is sent to a server. How to answer reports, and what to write to a developer
whose app you remove: [docs/REPORTS.md](docs/REPORTS.md). The terms of use are part of `site/index.html`.
If you run your own store, read them and change what doesn't fit: they are promises you make.

## Tests

```sh
npm ci
npx playwright install chromium
npm test                                             # the store in a browser, with a fixed catalog and no network
python3 -m unittest discover -s tests                # the build and the app data tools
node --test tests/*.test.mjs                         # the checks of submissions and the import
(cd server && cargo test && cargo build)             # the service
```

`npm test` includes the accessibility checks (`tests/a11y.spec.mjs`). The tests that need the service are skipped unless
`XDCSTORE_BIN` names it, for example `XDCSTORE_BIN=server/target/debug/xdcstore npx playwright test tests/login.spec.mjs`.
CI runs all but `tests/review-sandbox-domain.spec.mjs` on each pull request and on pushes to `main`.

## Licence

The code is licensed under the [GNU Affero General Public License, version 3](LICENSE) (`AGPL-3.0-only`). You may use,
change and share it. If you pass on a changed version, or let people use it over a network, you have to offer them its
source code under the same licence. To contribute, see [CONTRIBUTING.md](CONTRIBUTING.md).

This doesn't cover the apps in the store, which have their own licences, the logos of the messengers in `site/messengers/`,
which belong to their projects, or the [Material icons](https://github.com/google/material-design-icons) (Apache-2.0).
