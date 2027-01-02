# Submissions and review

> Status: new versions of listed apps come this way. Sending in an app is built, but not open to everyone at miniapps.chat yet.

The catalog repository is the source of truth for the store. Every app is a file,
`catalog/<app id>.json`, and every new app or change is a pull request.

```
developer ──▶ submit page ──▶ pull request ──▶ CI: checks, AI report, screenshots ──▶ review bundle
                                                                                        │
store build ◀── pin + screenshots commit, merge ◀── reviewer approves in the review UI ◀┘
```

## Rights and licence

Every submission needs two things, on the submit page and in the file:

- **Permission.** The developer confirms that they made the app, or have permission to publish everything in
  it under the app's licence: code and libraries, artwork and icons, sounds and music, fonts, and names and
  logos. Other people's game graphics, brands or sound samples are only allowed with their permission. On
  the submit page that is a required checkbox; in the file it is `"rights_confirmed": true`.
- **A licence and its file.** `license` is the app's licence as an [SPDX](https://spdx.org/licenses/) id or
  expression (`MIT`, `GPL-3.0-or-later`, `MIT OR Apache-2.0`). The full licence text, with the copyright
  line, has to be in a file named `LICENSE`, `LICENCE` or `COPYING` (any extension) at the top of the `.xdc`
  or at the top of the source repository (`repo`, or a GitHub or Forgejo link in `source_code_url`).
  Libraries and assets from others keep their own licence notices.

The checks in CI look for that file, in the `.xdc` first and then in the repository; without it the
pull request fails. The reviewer checks that the file matches `license` and that nothing in the app
looks borrowed without permission.

## Rules of this store

The rules above apply to every store built from this code. Each store can add its own; someone who runs
their own instance replaces this section with theirs. If you'd like other rules, you're welcome to fork the
store and run your own. For the store at miniapps.chat:

**What it's for.** This store's main purpose is to spread webxdc and the technology around it, and to show
what's possible with it. The rules below come on top of the store's terms of use.

- **No apps for adults only.** The store has no age checks yet, so it only accepts apps that wouldn't need
  an 18+ age rating: no explicit sexual content, no graphic violence, no gambling. Reviewers turn down a
  submission that would. This may change once the store can handle age ratings.
- **No political apps.** This store stays out of politics: it doesn't take apps whose purpose is political
  campaigning or activism. The one exception is advocacy for free and open source software and for the
  right to repair, which is close to what this store is about. That isn't a judgement on anyone's views;
  such apps can still be shared in chats or through other sources.
- **No extremist content.**
- **Personal opinions.** Apps may contain their authors' personal opinions. Those are the authors' own, not
  the store's, and we treat them the same whichever side they take, as long as they don't call for violence
  or hatred. We may choose not to feature apps that show off-topic opinions, for example in the editor's
  picks.
- **AI-made apps are welcome.** Code, artwork or text made with AI is fine, as long as you, the author,
  take full responsibility for it: you guarantee that it doesn't copy anyone else's work without permission
  and that it follows these rules. That's easier than it sounds: your AI agent can help you look for
  borrowed code, art or sounds and go through these rules with you. The responsibility stays with you.
- Not every app has to be in this store. Reviewers may turn down an app that doesn't fit, and say why.

**Want the Polished badge?** It's optional: an app doesn't need it to be in the store. Before you submit, have
a look at [what the badge asks for](POLISHED.md). If your app meets every point that applies to it, it can get the
badge with the approval. If something is missing, the approval comment says what.

**Code of conduct.** Be kind and respectful to each other, in submissions, reviews, pull requests and
reports, whatever someone's background or views. Discuss the app, not the person. Insults, harassment
and pile-ons aren't welcome; reviewers may hide such comments or reviews.

## 1. Submit page (`site/submit/`)

The published store only has this page when the repository variable `SUBMISSIONS_OPEN` is `true`
(`.github/workflows/pages.yml` leaves it out otherwise).

The form is the same in two places: in the store as a static page, and on the service at `/developer/submit` for
people who signed in (see [SERVER.md](SERVER.md#developer-pages)). Profile → Submit an app says "Soon" and doesn't link to it until submissions
are open. Before the first app it asks for the **developer
profile** (name required; profile and donation links optional), kept in the browser. Releases on GitHub or one of the store's [Forgejo servers](#forgejo-servers) are the recommended source. Guided fields with explanations, live validation
with the same rules CI uses (`site/submit/schema.js`), and the chat behaviours with the exact labels and icons the
store shows on app pages, grouped, with different options for apps and games. Two ways to send it:

- **Signed in on the service** (where `XDCSTORE_SUBMIT` allows it): the service checks the basics, keeps the submission
  until a reviewer has had [a first look](#a-first-look-before-anything-is-public), and then opens the pull request itself,
  through its GitHub App, from a branch `submission/<id>-…`. No GitHub account needed, and the pull request doesn't name the
  store account. Afterwards the
  developer follows the submission there and can change or withdraw it while it is open.
- **Open the pull request on GitHub**: GitHub's new-file page with the finished file, which forks the
  repository and proposes the pull request in a few clicks.

The app has to be in a public repository on GitHub or one of the store's Forgejo servers, with the `.xdc` attached to a release. The form
offers no file upload and no direct link, and the service refuses both: this way nobody can send us files directly, and there is a public
account and history behind every app. Before uploads open, they need protection against illegal files. The checks still
understand `"upload": true` and `xdc_url`, for apps that maintainers add or import themselves.

The page says before the form and at the button that a submission is public and stays in the history. Before you
link to it, go through [PRIVACY.md](PRIVACY.md), which also switches on the submissions part of the privacy policy.

Self-hosted stores point the page at their repository with the `xdcstore-repo` and `xdcstore-branch`
meta tags in `site/submit/index.html`, and at their service with `xdcstore-service`.

### Forgejo servers

The store reads releases from GitHub and from the Forgejo (or Gitea) servers on a list that whoever runs it extends:
`forgejo_servers` in the data repository's `store.json`. Without it, that's only Codeberg.

```json
{ "format": 1, "forgejo_servers": ["codeberg.org", "git.example"] }
```

Host names only: the server has to answer on https at its own host name, without a port or a folder. The store calls its public
API (`/api/v1/repos/…`), so the repositories have to be public. Add a server only if you trust whoever runs it: the scripts
ask it every day, and its answers decide which files are offered for review. What the store ships is still pinned to
the checksum of the reviewed file.

The list counts everywhere: the submit page names these servers and follows a pasted repository link, the checks refuse a
`forge` that isn't on it, developers can [claim](SERVER.md#claiming-an-app) apps from these servers, and the release watcher and the xdcget import read no others. If you take a server off the list,
its approved apps stay in the store at their reviewed version, so the build still downloads them from there, but they
get no updates. `check_data.py` names them, so that you can move them to another source or remove them.

Someone whose app is on another server can open an issue in the data repository and ask for the server to be added; the submit
page links to it.

## 2. Checks in CI (`submission.yml`, `scripts/review/`)

The app data, and the pull requests that change it, are in the [data repository](../README.md#app-data). So are the
workflows `submission.yml`, `release-watch.yml` and `xdcget-import.yml`; they run the scripts of this repository at
the commit named in the data repository's `.github/code-commit`. Repository variables and secrets for them belong there too.

Runs for every pull request that touches `catalog/`, with `pull_request_target`. It **never checks out or
runs the pull request's code**: it runs our own scripts at that commit and reads the submission
files through the API as data. The submitted app only runs in headless Chromium, cut off from the network:
its page's only proxy is the app's own file server, which answers for nothing else (so no other hosts and
no other ports on the runner, also not over WebSocket or from workers), WebRTC may only use that proxy and
QUIC is off (`harness.mjs`). Chromium runs with its own sandbox; the workflows allow the user namespaces it
needs, and without them launching fails instead of running unprotected (`XDC_BROWSER_SANDBOX=0` overrides
that for local runs). Two jobs:

- **check** (no secrets, every pull request): `run.mjs`, everything below except the AI steps. It checks
  the commit the event was about; if the pull request has moved on since, it stops instead.
- **ai** (needs `AI_API_KEY`, or Anthropic's keyless sign-in, see [AI sign-in](#ai-sign-in)): `ai-run.mjs`, the AI report and AI screenshots. It runs only for trusted
  pull requests: by an owner, member or collaborator, from a branch of the repository itself (but not the
  service's submissions, `submission/*`), or once a maintainer adds the **`ai-review`** label (look
  at the pull request first; the run covers the commit it was labelled at). Even then the key stays out of
  the process that runs the app: the app runs in `driver.mjs`, a separate process started with a clean
  environment, and the AI only sees screenshots and text from it. That keeps the key from the app itself,
  not from an exploit of Chromium (see above), which is why the ai job needs a trusted pull request. AI
  results are reused only from earlier AI bundles that a `submission.yml` run made (`prev-bundle.mjs`).
  The report is posted as a pull request comment (public, like the pull request), as plain text: no
  mentions, links, images or HTML.

`node scripts/review/run.mjs` does, per app:

- **validate** the file (`schema.js`), including `license` and `rights_confirmed` (see
  [Rights and licence](#rights-and-licence));
- **fetch** the `.xdc` (the GitHub release named by `version`, else the newest; or the `xdc_url`; or the
  uploaded `catalog/<id>.xdc`), at most 50 MB, and record its sha256. A `sha256` in the file that doesn't
  match is an error;
- **unpack** it with a strict zip reader (`zip.mjs`: no `..` or absolute paths, size and file count limits);
- **check** it (`check.mjs`): the licence file (in the `.xdc`, else at the top of the source repository;
  missing is an error); `index.html`, `manifest.toml`, icon, size; which webxdc APIs the code calls;
  claimed behaviours vs. the code (claims "Live" but never joins a realtime channel, and so on);
  review-only flags: network attempts, `eval`, obfuscation, external URLs, `sendToChat`, `importFiles`,
  notifications;
- **AI suspiciousness report** (`ai-report.mjs`, ai job): the model reads the code and the findings and lists what a
  reviewer should look at, plus suggested category and behaviours. It only advises;
- **screenshots** (`shots.mjs`): the developer's own `screenshot_urls` and the first screen (check job),
  then in the ai job an AI agent that uses the app
  for a few steps (types sample text, adds items, starts a game) and picks screens that show it in use.
  Without an AI token: the first screen.

With the data on a Forgejo server, [`docs/forgejo/submission.yml`](forgejo/submission.yml) does the same there; its top says what
differs, and [SELF-HOSTING.md](SELF-HOSTING.md#data-on-forgejo) how to set it up.

The output is a **review bundle** (`index.json`, then per app `report.json`, `ai-report.json`,
`screenshots.json`, `polished.json`, `screenshots/`, `files/`, `app.xdc`), uploaded as the artifact
`review-pr-<number>-<head commit>`; the ai job adds the AI parts and uploads `review-pr-<…>-ai`, which the
review UI prefers. The check job fails when a check found an error, so the pull request shows it.
The review UI only trusts such an artifact when it was made by a `submission.yml` run for a pull request
(`pull_request_target`) or by hand on the default branch, and only when its `index.json` names the pull
request's current head commit: other workflows run with the pull request's own workflow files and could
upload an artifact with the same name.

### AI provider

Nothing is tied to one provider. Repository settings → Secrets and variables → Actions:

| name | kind | meaning |
|---|---|---|
| `AI_API_KEY` | secret | the token; without it the AI steps are skipped |
| `AI_PROVIDER` | variable | `anthropic` (default) or `openai` (any OpenAI-compatible API) |
| `AI_MODEL` | variable | model id; default `claude-opus-5-5` for anthropic, required for openai |
| `AI_BASE_URL` | variable | for OpenAI-compatible hosts (Hetzner, self-hosted, ...) |

`scripts/review/ai.mjs` is the one place that talks to providers; another API is one more function there.

### AI sign-in

Two ways, pick one:

- **A key**: the `AI_API_KEY` secret. Works with every provider. Give it its own workspace with a spending
  limit, so a leaked key can't cost much.
- **Without a key, for Anthropic**: [Workload Identity Federation](https://platform.claude.com/docs/en/manage-claude/wif-providers/github-actions).
  The ai job asks GitHub for a short-lived identity token (it has `id-token: write` for this) and the SDK
  trades it for an Anthropic access token that lasts minutes. Nothing long-lived is stored, so nothing
  can leak. Leave `AI_API_KEY` empty (a key wins if both are set) and set these repository **variables**
  (IDs, not secrets):

  | variable | meaning |
  |---|---|
  | `ANTHROPIC_FEDERATION_RULE_ID` | the rule, `fdrl_…` |
  | `ANTHROPIC_ORGANIZATION_ID` | the organization's UUID (Console → Organization) |
  | `ANTHROPIC_SERVICE_ACCOUNT_ID` | the rule's service account, `svac_…` |
  | `ANTHROPIC_WORKSPACE_ID` | only if the rule covers several workspaces, `wrkspc_…` |

  In the Claude Console (Workload identity → Connect workload, issuer GitHub Actions), make a rule that
  matches **only this job**, with `<owner>/<repo>` being the data repository, where this workflow runs:

  - subject: `repo:<owner>/<repo>:pull_request` (what a `pull_request_target` run's token carries; a
    manual run carries `repo:<owner>/<repo>:ref:refs/heads/main`, so it needs a second rule or a
    `repo:<owner>/<repo>:` prefix plus the claims below)
    The release watcher and the import start the checks as manual runs, so their AI reports need that second rule too
    (`event_name` = `workflow_dispatch`, same `ref` and `job_workflow_ref`).
  - claims: `ref` = `refs/heads/main` (the default branch, whose workflow `pull_request_target` runs),
    `event_name` = `pull_request_target`, `repository_owner` = `<owner>`, and if the Console offers it,
    `job_workflow_ref` = `<owner>/<repo>/.github/workflows/submission.yml@refs/heads/main`
  - audience: `https://api.anthropic.com`

  The Console's Test step shows which claims a real run carries; check them there before saving the rule.

  **Never let the rule match the plain `pull_request` event** or any ref but the default branch: those
  runs can use a fork's own workflow file, which could ask for a token. `pull_request_target` always runs
  the workflow file from the default branch, and the job's trust check above decides who gets a run.
  The token stays in the job's main process, like the key: the app's driver starts without it.

### Locally

```sh
npm ci
git clone https://github.com/experintellia/miniapps.chat-data data   # the apps whose ids are taken
node scripts/review/run.mjs --out review-out catalog/my-app.json            # downloads the .xdc
node scripts/review/run.mjs --out review-out --xdc my-app.xdc catalog/my-app.json   # uses a local file
```

## 3. Review UI (`server/`)

Part of the one small service (see [SERVER.md](SERVER.md)). A reviewer opens a pull request and gets:

- **Checks**: the findings, the webxdc APIs used, claimed vs. detected behaviours, the submission fields;
- **AI report**: risk, findings with file and line, suggestions compared with what was submitted;
- **Test**: the app running for 2 to 4 chat members side by side. Updates and realtime data go between
  them like in a chat, with an event log and an offline switch to test late delivery. Each member is a
  sandboxed frame without access to the review UI (opaque origin, or its own subdomain of a separate
  sandbox domain if the instance has one; its own capability URL, CSP). **Reopen app** closes and opens
  the app in every member while the updates stay;
- **Screenshots**: pick and order the screenshots the store shows;
- **Polished**: the checklist of the [Polished badge](#polished-badge);
- **Code**: every file of the `.xdc` in a read-only Monaco editor. The service fetches the pinned version
  from a CDN once, checks each file against `server/static/monaco-files.json` and serves it itself.

**Approve and merge** first commits, on top of the reviewed commit, the catalog file **pinned** to the
reviewed `.xdc` (its `sha256`, and for releases the tag as `version` and its date as `released_at`) and the approved screenshots
(`screenshots/<app id>/`), plus the Polished checklist if the reviewer filled it in, then merges, and comments on the pull request. Everything is pinned to the
reviewed commit, so a later push can't slip through. For pull requests from the repository itself the
commit goes on their branch; forks can't be pushed to, so their reviewed commit is copied to a
`review/pr-<n>` branch, gets the commit there and is merged from it with a short-lived pull request (the forge then shows the pull request as
merged) and the branch is deleted. A pull request that also changes files outside `catalog/` (checked
against the forge's list of changed files, not the bundle) can't be approved here; it needs a normal code
review. The same goes for one that changes, removes or renames files of an app that isn't part of the
submission: only `catalog/<id>.json` and `catalog/<id>.xdc` of the apps under review may be touched. A pull request has to go
to the store's own branch; towards any other one the forge's list of changes would leave out what else is on
that branch. And when the checks ran again after the reviewer opened it, they have to look again first. **Request changes** posts the reviewer's note as a comment. The store's next build picks up the app.

### Updates

Updates go through the same pipeline, but as a quick review: a supply-chain attack usually comes as an
update of an app that was clean before, so updates are reviewed too, just faster. For a pull request that
changes an existing `catalog/<id>.json`, CI also fetches the **approved version** (the pinned file on the
base branch, checked against its `sha256`) and writes `previous/` and `changes.json` into the bundle. The
review UI then opens on a **Changes** tab: which files changed, were added or removed (with sizes), and a
side-by-side diff of each one. Minified code is marked; its diff says little, but "only the CSS changed"
still says a lot. Above the files, a table shows the old and new value of every listing field that changed,
and a warning appears when the source, author or donation link did. The store's screenshots stay unless the reviewer picks new ones.

Apps from **releases on GitHub or one of the store's [Forgejo servers](#forgejo-servers)** update by themselves: the **release watcher**
(`release-watch.yml`, `scripts/review/watch-releases.mjs`; daily) looks for a newer
release of every pinned app and opens an update pull request that moves `version` to the new tag, then
starts the checks on it. The store build only ships the pinned file, so a release reaches the store only through a merged pull
request. The watcher works while submissions from outside are closed, and without AI access (the AI
report is then left out).

- One update per app at a time; newer releases wait until it is merged or closed. **Close it without merging to skip that
  version**; the next one is offered again.
- At most 5 new ones per run (repository variable `UPDATE_MAX_NEW`), the longest waiting releases first.
- Newer means published later than the version in the store. Pre-releases only count for apps that are on one.
- The checks also compare the licence files of the two versions and warn when they differ.
- The run fails, and GitHub sends its usual mail, if an update couldn't be opened or many apps couldn't be checked.
- It needs Settings → Actions → General → "Allow GitHub Actions to create and approve pull requests".

**Apps in `catalog.json`**, which the store added itself, are watched too. Their store page stays in `catalog.json`, so the pull request adds a
`catalog/<id>.json` with only the new version: `repo`, `forge`, `asset`, `version`, `sha256`, `released_at` and
`"listed": true`. Once approved, it counts instead of the version in `pins.json`. The review shows it like any update, without the
Store page tab: change texts in `catalog.json`. The checks accept `"listed"` only on the watcher's
`update/<id>/<tag>` branches of the repository itself, and the build only if the release comes from the same repository as
the pinned one. After a licence change, `python3 scripts/pin_apps.py --licenses <id>` reads the new text; it also
moves the version into `pins.json` and removes the file. Remove the file too when you remove an app.

Approve an update on the review page, not with GitHub's merge button: only the review page pins the new file. Without
that, an app with its own file in `catalog/` disappears from the store, and one in `catalog.json` stays at an old file.

Apps from a direct link or an upload are updated by hand: a pull request with the new link or file. The
old `sha256` may stay in the file; approving re-pins it.

### Store page

Every review has a **Store page** tab: the listing (name, subtitle, description, category, tags, chat
behaviours) as editable fields next to a preview of the app page, with the AI's draft (subtitle,
description, category, behaviours) one click away. Edits go with **Approve and merge** and land in the
merged catalog file; the service accepts only these fields and checks them with the submission rules.
The approval comment says which fields the reviewer changed.

### Polished badge

The **Polished** tab has the checklist of the [Polished badge](POLISHED.md) (`site/polished.json`). The check job runs the
automatic checks (`scripts/check-polished.mjs`) and writes them to `polished.json` in the bundle; the reviewer
answers the rest with *Met*, *Not met* or *Doesn't apply*, and can overrule an automatic check. The line above the
list says what approving will do to the badge. [REVIEWING.md](REVIEWING.md) says how to test an app for it.

- With **Approve and merge**, the service writes the record `polished/<app id>.json` for the reviewed `.xdc`, and the
  next store build awards the badge if nothing required is open. The approval comment lists what isn't met or not checked yet.
- Without any answer nothing is written. So the checklist is optional, and an update keeps the badge it has.
- Answers for an update start a new checklist, which replaces the old one. The tab warns if the app would lose its badge.
- The service checks the answers again and doesn't take "passed automatically" from the page, only from the bundle.
- The app's entry in `reviews.json` isn't changed. If it no longer fits the badge, the tab and the approval comment say so.

### A first look before anything is public

A pull request is public at once, and its history stays. So whatever people send from `/developer` (a new app, a change of a listed app, a
change of an open submission) first waits on the service: the texts in its database, the file in `waiting/` in its data folder. Nothing of
it goes to GitHub, and neither the checks nor the AI see it. That goes for everybody, also for developers who claimed an app.

- Reviewers find it at `/review` under "Waiting for a first look", with all texts, what changed, and every file in the `.xdc`.
  On a phone a file opens over the whole screen, with **Previous** and **Next** through the changed files (or through all of them for a new app).
  What can't be shown is listed with its type and size. If the sender has no accepted app yet (sent from `/developer` or claimed), pictures, videos and sounds stay
  covered, and aren't even loaded, until the reviewer uncovers that one or presses **Show all pictures**. From everyone else they show right away.
  Nothing plays and the app doesn't start by itself, and **Turn it down** works without opening anything. Pictures written into other files (`data:`
  addresses) and bytes of the `.xdc` that belong to no file are pointed out. **Let it through** opens the pull request (or adds the change to the open one), and then the normal review starts.
  **Turn it down** deletes the texts and the file. The sender sees the reason, if there is one, for 30 days.
- Up to 50 submissions with 500 MB of files can wait from developers a reviewer let through before, or who manage an app, and the same again from everyone else, so that
  new accounts can't take all the places.
- What is only linked is fetched when it is sent: the newest release's `.xdc` (up to 50 MB) and the screenshots. Only public servers are asked, over https.
  Letting it through pins exactly these files (`version`, `sha256`, `screenshot_sha256`). If the address has something else later, the checks refuse it and don't keep it.
  "Check again" with a new release waits for a first look, too.
- If the app is in the store and the file is a new one, the files are compared with the version there (fetched from the store, and checked against the `sha256` in
  `apps.json`): which are new, changed or removed, and a text's changes line by line, as on the **Changes** tab of an [update](#updates).
- The sender sees the steps from "Sent" to "In the store" from the start. The service looks at the store's `apps.json` every ten minutes and notes when a new app is
  there, or when a changed app's entry is different, so the last step has the right date. If a change can't be seen in the entry, it counts as live after two hours, without a date.
- Sending it again replaces what waits. A reviewer's decision only counts for the version they saw.

What this can't cover:

- **New releases of apps that are in the store.** The daily release check opens its pull request without a first look (see below), and the results of the checks,
  with the app's files, are public.
- **Pull requests that people open on GitHub themselves.** They are public under their own account before we see them.

### Changes by an app's developer

Someone who [claimed an app](SERVER.md#claiming-an-app) can send a new store page for it from the service. For an app that is a
`catalog/<id>.json` already, that is a normal change of this file. An app from `catalog.json` moves into its own file with this
change: the service writes `catalog/<id>.json` with the developer's texts, the source and the pinned version and `sha256` from
`pins.json`, and `"claimed": true`, on a branch `submission/claim/<id>-…`. So the change brings no new app file with it; new releases
come through the release watcher afterwards.

- If an update already moved the app's version in a `catalog/<id>.json` with `"listed": true`, the version comes from that file.
- The checks trust `"claimed"` only on such a branch of this repository, which only the service makes (or in an update of a file that
  had it before), and report it as an error anywhere else.
- Once merged, the file replaces the app's entry in `catalog.json`, but only if it has the same source as the app's pin in
  `pins.json`. `featured`, `edition` and the screenshots stay until the file has its own. Tags that the form
  doesn't offer stay as well.
- `asset` names the release file the store has now, so a release with several `.xdc` files keeps giving the right one. The watcher
  follows it when only the version in its name changes.
- The review page compares the change with what the store shows now, like an update. The source can't change this way.

### Apps from the official collection (xdcget import)

The apps of the official webxdc collection ([webxdc.org/apps](https://webxdc.org/apps/), built with xdcget)
are not taken over as they are: each one comes in as its own pull request and is reviewed like a submission.
`xdcget-import.yml` runs `scripts/review/import-xdcget.mjs`, which reads
`xdcget-lock.json` and, newest first, opens a pull request per app that the store doesn't have yet, branch
`import/xdcget/<app id>`, label `xdcget-import`. The file is prefilled from what xdcget knows (name, its
one-line description, the release on GitHub or a listed Forgejo server, the developer from the repo owner, screenshots from
the README) and from our earlier entry in `catalog.json`, and marked `"imported": "xdcget"`.
The pull request lists what still needs a human.

- Only a few are open at a time (input `max_open`, or the variable `XDCGET_MAX_OPEN`, default 2). The
  workflow is only started by hand for now. Once submissions are open, a daily run and every merged
  or closed import open the next ones by themselves.
- In the review UI an imported app opens on the **Store page** tab with a checklist: subtitle, description,
  category, behaviours, screenshots, licence, tried in the Test tab. A field counts once edited or marked *Looks good*.
  Approving with open items asks first.
- **Licences.** An import has no `rights_confirmed` (the developer didn't send it), but it needs a licence like
  any submission. Apps without a licence file at the top of their source repository, or whose licence the forge
  doesn't recognise, are not imported; the `apps` input imports one anyway. They are a to-do list for asking
  their developers, but this repository and its logs are public, so a run only counts them:
  `node scripts/review/import-xdcget.mjs --licence-todo licence-todo.md` writes the list on your own computer.
  Apps already in `catalog.json` stay listed meanwhile. A licence checked when an app was pinned
  (`pins.json` + `licenses/<id>.txt`) counts without asking the forge.
- Apps the editors left out are never imported, not even with `apps`: their ids go into the repository variable
  `XDCGET_SKIP` (Settings → Secrets and variables → Actions → Variables), comma-separated. The licence id comes from the forge (or our pin) and is on the Store page, to check
  against the licence file.
- **Close without merging** to leave an app out; the import then skips it. Run the workflow with
  `apps: <id>` to import it again.
- Once merged, the reviewed `catalog/<id>.json` replaces the app's `xdcget` entry in `catalog.json`
  (which keeps only `featured` and `edition`), but only if it has `"imported": "xdcget"` and the same source
  repo (or direct link) as the app's pin in `pins.json`, and from then on the pin for it is no longer used; otherwise the build keeps the entry in `catalog.json` and
  skips the file.
- The checks trust `"imported": "xdcget"` only on an `import/xdcget/<id>` branch of this repository (or in an
  update of a file that was imported before) and report it as an error anywhere else. A submission whose id
  is taken by any app in `catalog.json` is an error too, unless that app is from the official collection and
  this is its import, or its developer claimed it.

### Not every commit costs an AI run

The AI steps are the expensive part, so they aren't repeated needlessly: the ai job fetches the pull
request's last AI bundle and keeps the AI report and AI screenshots of every app whose `.xdc`, listing text
and AI model are unchanged (`ai-key.txt` in the bundle). A commit that only changes the license, donation link or
screenshot links, or the commit the review UI adds when approving, doesn't rerun the agent. A manual run with
`fresh` redoes them.
