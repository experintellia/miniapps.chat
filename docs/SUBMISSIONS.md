# Submissions and review

> Part of the plan in issue #24. Status: first version, not used for real submissions yet.

The catalog repository is the source of truth for the store. Every app is a file,
`catalog/<app id>.json`, and every new app or change is a pull request.

```
developer ──▶ submit page ──▶ pull request ──▶ CI: checks, AI report, screenshots ──▶ review bundle
                                                                                        │
store build ◀── merge + screenshots commit ◀── reviewer approves in the review UI ◀─────┘
```

## 1. Submit page (`site/submit/`)

A static page in the store (Profile → Submit an app). Guided fields with explanations, live validation
with the same rules CI uses (`site/submit/schema.js`), and the chat behaviours with the exact labels the
store shows on app pages. "Open the pull request" goes to GitHub's new-file page with the finished file,
which forks the repository and proposes the pull request in a few clicks. The developer needs a GitHub
account for now; once Delta Chat and Fediverse login exist, the service can open the pull request for
them (`Forge::open_pull_request`).

Self-hosted stores point the page at their repository with the `xdcstore-repo` and `xdcstore-branch`
meta tags in `site/submit/index.html`.

## 2. Checks in CI (`.github/workflows/submission.yml`, `scripts/review/`)

Runs for every pull request that touches `catalog/`. It uses `pull_request_target`, so pull requests from
forks get the AI token too, and that is only safe because it **never checks out or runs the pull
request's code**: it runs our own scripts from the base branch and reads the submission files through the
API as data. The submitted app itself only runs in headless Chromium without network.

`node scripts/review/run.mjs` does, per app:

- **validate** the file (`schema.js`);
- **fetch** the `.xdc` (newest GitHub release, or the `xdc_url`), at most 50 MB;
- **unpack** it with a strict zip reader (`zip.mjs`: no `..` or absolute paths, size and file count limits);
- **check** it (`check.mjs`): `index.html`, `manifest.toml`, icon, size; which webxdc APIs the code calls;
  claimed behaviours vs. the code (claims "Live" but never joins a realtime channel, and so on);
  review-only flags: network attempts, `eval`, obfuscation, external URLs, `sendToChat`, `importFiles`,
  notifications;
- **AI suspiciousness report** (`ai-report.mjs`): the model reads the code and the findings and lists what a
  reviewer should look at, plus suggested category and behaviours. It only advises;
- **screenshots** (`shots.mjs`): the developer's own `screenshot_urls`, and an AI agent that uses the app
  for a few steps (types sample text, adds items, starts a game) and picks screens that show it in use.
  Without an AI token: the first screen.

The output is a **review bundle** (`index.json`, then per app `report.json`, `ai-report.json`,
`screenshots.json`, `screenshots/`, `files/`, `app.xdc`), uploaded as the artifact
`review-pr-<number>-<head commit>`. The job fails when a check found an error, so the pull request shows it.

### AI provider

Nothing is tied to one provider. Repository settings → Secrets and variables → Actions:

| name | kind | meaning |
|---|---|---|
| `AI_API_KEY` | secret | the token; without it the AI steps are skipped |
| `AI_PROVIDER` | variable | `anthropic` (default) or `openai` (any OpenAI-compatible API) |
| `AI_MODEL` | variable | model id; default `claude-opus-5-5` for anthropic, required for openai |
| `AI_BASE_URL` | variable | for OpenAI-compatible hosts (Hetzner, self-hosted, ...) |

`scripts/review/ai.mjs` is the one place that talks to providers; another API is one more function there.

### Locally

```sh
npm ci
node scripts/review/run.mjs --out review-out catalog/my-app.json            # downloads the .xdc
node scripts/review/run.mjs --out review-out --xdc my-app.xdc catalog/my-app.json   # uses a local file
```

## 3. Review UI (`server/`)

Part of the one small service (see [SERVER.md](SERVER.md)). A reviewer opens a pull request and gets:

- **Checks**: the findings, the webxdc APIs used, claimed vs. detected behaviours, the submission fields;
- **AI report**: risk, findings with file and line, suggestions compared with what was submitted;
- **Test**: the app running for 2 to 4 chat members side by side. Updates and realtime data go between
  them like in a chat, with an event log and an offline switch to test late delivery. Each member is a
  sandboxed frame without access to the review UI (opaque origin, its own capability URL, CSP);
- **Screenshots**: pick and order the screenshots the store shows;
- **Code**: every file of the `.xdc` in a read-only Monaco editor.

**Approve and merge** merges the pull request (pinned to the reviewed commit, so a later push can't slip
through), commits the approved screenshots to `site/screenshots/<app id>/` and comments on the pull
request. **Request changes** posts the reviewer's note as a comment. The store's next build picks up the app.

Updates of an app are reviewed the same way.
