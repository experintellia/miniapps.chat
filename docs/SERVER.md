# The service (`server/`)

> Status: first version. Today it runs the review UI; login, ratings and reviews come next (issue #24).

One binary (Rust) with an SQLite file. Everything people *read* in the store stays static, so if the
service is down, browsing still works. Nothing in the code
assumes a domain. The examples here use `store.example` for the store and `review.store.example` for this service;
put in your own.

Setting up a whole store, from the fork to this service: [SELF-HOSTING.md](SELF-HOSTING.md).

## Run it

```sh
cd server
cargo build --release
XDCSTORE_REVIEWER_TOKEN=$(openssl rand -hex 24) \
GITHUB_REPO=owner/catalog-repo GITHUB_APP_ID=123456 GITHUB_APP_PRIVATE_KEY_FILE=/etc/xdcstore/app.pem \
GITHUB_WEBHOOK_SECRET=... XDCSTORE_DATA=/var/lib/xdcstore \
./target/release/xdcstore
```

| variable | default | meaning |
|---|---|---|
| `XDCSTORE_LISTEN` | `127.0.0.1:8080` | put a reverse proxy with TLS in front (Caddy, nginx) |
| `XDCSTORE_PUBLIC_URL` | | e.g. `https://review.store.example`; with https, cookies are `Secure` |
| `XDCSTORE_DATA` | `data` | SQLite database and cached review bundles |
| `XDCSTORE_REVIEWER_TOKEN` | | temporary reviewer login until Delta Chat / Fediverse login exist |
| `XDCSTORE_FORGE` | `github` | which forge adapter: `github` or `local` |
| `XDCSTORE_MONACO_DIR` | | serve the code editor from here (`monaco-editor/min`) instead of the copy the service fetches from jsDelivr once and checks against known hashes |
| `XDCSTORE_LOCAL_DIR` | | for `local`: folder of review bundles, one per pull request number |
| `XDCSTORE_SUBMIT` | | `1` turns on `POST /api/submit` (uploads; the service opens the pull request) |
| `XDCSTORE_SUBMIT_ORIGINS` | | comma-separated origins of store pages that may call it, e.g. `https://store.example` |
| `XDCSTORE_TRUST_PROXY` | | `1` behind a reverse proxy: take the client address for rate limits from `X-Forwarded-For` |
| `GITHUB_REPO`, `GITHUB_BRANCH` | `main` | the repository with the app data |
| `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` or `_FILE` | | the GitHub App |
| `GITHUB_WEBHOOK_SECRET` | | the app's webhook secret |
| `GITHUB_TOKEN` | | development only, instead of an app |

On a VPS (a small Hetzner one is plenty): a system user, the binary, a systemd unit with these variables
in an `EnvironmentFile`, and Caddy for TLS (`review.store.example { reverse_proxy 127.0.0.1:8080 }`).

## Container image

`server/Dockerfile` builds the service as an image (build from the repository root:
`docker build -f server/Dockerfile .`). It runs as user 1000, keeps everything in the `/data` volume
(database, cached review bundles, the editor's files), listens on port 8080, stops cleanly on SIGTERM and
has a health check (`xdcstore healthcheck`, which calls `/healthz`). `server/app.json` gives Dokku the same
health check for zero-downtime deploys.

The **Service image** workflow (`.github/workflows/service-image.yml`) only runs when started by hand. It
builds the image for amd64 and arm64 and pushes it to `ghcr.io/<owner>/miniapps-api` (or the
`SERVICE_IMAGE` variable), tagged with the full commit SHA and `latest`. Make the package public once after
the first build (the package's settings on GitHub → Change visibility), so the server can pull it.

With **deploy** ticked, and only when run from the default branch, it then makes one SSH call to the
server that sends nothing but that tag. The server does the rest: limit the key there to a forced command
that pulls `<image>:<tag>`, checks it and deploys it, so a leaked key can do nothing else. Set the
variables `DEPLOY_HOST`, `DEPLOY_HOSTKEY` (the server's host key from `ssh-keyscan`, checked) and
optionally `DEPLOY_USER` (default `ci`), and the secret `DEPLOY_KEY`. The deploy job uses the `production`
environment, where required reviewers can be added.

With Dokku, the service's settings go in with `dokku config:set` before the first deploy, and `/data` needs
a storage mount that belongs to user 1000. `XDCSTORE_LISTEN=0.0.0.0:8080` and `XDCSTORE_DATA=/data` are the
image's defaults; set `XDCSTORE_TRUST_PROXY=1`, `XDCSTORE_PUBLIC_URL` and `GITHUB_REPO`, and the secrets
(the GitHub App's ID, private key and webhook secret, the reviewer token) only on the server. The private
key can be one line with `\n` for the line breaks.

With `XDCSTORE_TRUST_PROXY=1` the service takes the **last** address in `X-Forwarded-For`, the one the
proxy in front of it added. With two proxies (Caddy in front of Dokku's nginx), nginx by default puts
its own view there, `127.0.0.1`, and every visitor would share one rate limit. Let nginx pass on what
Caddy sent: `dokku nginx:set --global x-forwarded-for-value '$http_x_forwarded_for'` (then
`dokku proxy:build-config --all`), and make sure the outer proxy sets the header itself rather than
passing on a client's.

Try it without GitHub: make a bundle with `node scripts/review/run.mjs --out /tmp/forge/1 --xdc app.xdc
catalog/app.json`, then run with `XDCSTORE_FORGE=local XDCSTORE_LOCAL_DIR=/tmp/forge`. Merges, comments
and commits are written to `/tmp/forge/actions.jsonl` instead, committed files to `branches/`, merged
ones to `main/`.

Rate limits (in memory only, nothing is stored): failed sign-ins, 10 per client per 15 minutes (no
overall cap, so nobody can lock the reviewers out; use a long random token, the server warns about a short
one); uploads, 5 per client per hour and 50 overall per day.

## Forges are adapters

All forge access goes through the `Forge` trait (`server/src/forge/mod.rs`): list submissions, read a pull
request and its review bundle, open/update/comment on/merge a pull request, commit to a branch, create,
merge and delete branches, read a file, verify webhooks.
It is an interface on purpose, so people can write an adapter for their forge or extend it. Only GitHub
(and `local` for development) exist today; Forgejo/Gitea with a bot token and GitLab are planned.

## GitHub App

A GitHub App instead of a bot account: tokens last an hour and only reach the repositories the app is
installed on. Each store instance registers its own app. [SELF-HOSTING.md](SELF-HOSTING.md#the-github-app) has the steps with a prefilled
form. Another way is GitHub's
[app manifest flow](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest)
with this manifest (change the URLs):

```json
{
  "name": "my-xdc-store",
  "url": "https://store.example",
  "hook_attributes": { "url": "https://review.store.example/webhook" },
  "redirect_url": "https://review.store.example/",
  "public": false,
  "default_permissions": { "contents": "write", "pull_requests": "write", "actions": "read", "metadata": "read" },
  "default_events": ["pull_request", "workflow_run"]
}
```

Or by hand: Settings → Developer settings → GitHub Apps → New, with the same permissions and events.
Then install it on the repository with the app data and no other, generate a private key, and set `GITHUB_APP_ID`,
`GITHUB_APP_PRIVATE_KEY_FILE` and `GITHUB_WEBHOOK_SECRET`.

Permissions are used for: reading pull requests and CI artifacts (the review bundles); contents write for
opening upload pull requests, committing the pinned file and screenshots to the pull request's branch,
`review/pr-<n>` branches for forks, and merging; commenting.

## Roles

One login for everyone, three roles: **user** (rates and reviews), **moderator** (moderates written
reviews), **reviewer** (reviews store submissions). For now the reviewer token signs in as reviewer.
