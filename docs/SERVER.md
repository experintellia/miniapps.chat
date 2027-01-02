# The service (`server/`)

> Status: first version. It runs login (Delta Chat, Fediverse), the review UI and download counts; ratings and reviews come next (issue #24).

One binary (Rust) with an SQLite file. Everything people *read* in the store stays static, so if the
service is down, browsing still works. Nothing in the code
assumes a domain. The examples here use `store.example` for the store and `review.store.example` for this service;
put in your own.

Setting up a whole store, from the fork to this service: [SELF-HOSTING.md](SELF-HOSTING.md).

## Run it

```sh
cd server
cargo build --release
XDCSTORE_PUBLIC_URL=https://review.store.example XDCSTORE_STORE_ORIGINS=https://store.example \
XDCSTORE_REVIEWERS=fedi:@you@your.server \
GITHUB_REPO=owner/catalog-repo GITHUB_APP_ID=123456 GITHUB_APP_PRIVATE_KEY_FILE=/etc/xdcstore/app.pem \
GITHUB_WEBHOOK_SECRET=... XDCSTORE_DATA=/var/lib/xdcstore \
./target/release/xdcstore
```

| variable | default | meaning |
|---|---|---|
| `XDCSTORE_LISTEN` | `127.0.0.1:8080` | put a reverse proxy with TLS in front (Caddy, nginx) |
| `XDCSTORE_PUBLIC_URL` | | e.g. `https://review.store.example`; with https, cookies are `Secure` |
| `XDCSTORE_DATA` | `data` | SQLite database and cached review bundles |
| `XDCSTORE_STORE_ORIGINS` | | comma-separated origins of the store; a login started there returns there with a store token |
| `XDCSTORE_REVIEWERS` | | comma-separated login identities that get the reviewer role: `dc:<key fingerprint>` for Delta Chat (with a bot that confirms the sign-in, see below) or `fedi:@simon@fediverse.example` for an account on a Mastodon-type server |
| `XDCSTORE_MODERATORS` | | the same for the moderator role |
| `XDCSTORE_DELTACHAT_URL` | | base URL of a deltachat-loginbot; with `_CLIENT_ID` and `_CLIENT_SECRET` turns on Delta Chat login |
| `XDCSTORE_FEDIVERSE` | on | `0` turns Fediverse login off |
| `XDCSTORE_INSECURE_FEDIVERSE` | | tests only: Fediverse login over plain http to local mock servers |
| `XDCSTORE_FORGE` | `github` | which forge adapter: `github` or `local` |
| `XDCSTORE_MONACO_DIR` | | serve the code editor from here (`monaco-editor/min`) instead of the copy the service fetches from jsDelivr once and checks against known hashes |
| `XDCSTORE_LOCAL_DIR` | | for `local`: folder of review bundles, one per pull request number |
| `XDCSTORE_SUBMIT` | | `1` turns on `POST /api/submit` (uploads; the service opens the pull request) |
| `XDCSTORE_SUBMIT_ORIGINS` | store origins | comma-separated origins of store pages that may call it, e.g. `https://store.example` |
| `XDCSTORE_SANDBOX_DOMAIN` | | optional, e.g. `sandbox.example.net`: run each emulator member on its own subdomain of this **separate** domain, so apps get real storage (see [The emulator's sandbox domain](#the-emulators-sandbox-domain)) |
| `XDCSTORE_APPS` | | the store's `apps.json` (address or file), e.g. `https://store.example/apps.json`; turns on [download counts](#download-counts) |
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
image's defaults; set `XDCSTORE_TRUST_PROXY=1`, `XDCSTORE_PUBLIC_URL`, `GITHUB_REPO` and
`XDCSTORE_REVIEWERS` (for example `fedi:@you@your.server`), and the secrets (the GitHub App's ID, private key
and webhook secret, the Delta Chat login bot's client secret) only on the server. The private
key can be one line with `\n` for the line breaks.

With `XDCSTORE_TRUST_PROXY=1` the service takes the **last** address in `X-Forwarded-For`, the one the
proxy in front of it added. With two proxies (Caddy in front of Dokku's nginx), nginx by default puts
its own view there, `127.0.0.1`, and every visitor would share one rate limit. Let nginx pass on what
Caddy sent: `dokku nginx:set --global x-forwarded-for-value '$http_x_forwarded_for'` (then
`dokku proxy:build-config --all`), and make sure the outer proxy sets the header itself rather than
passing on a client's.

## The emulator's sandbox domain

The review page's emulator runs the app once per chat member, each in a sandboxed frame. By default
those frames have an opaque origin on the service's own host: the app can't reach the review UI or the
login, and it needs nothing but the service's one hostname. The cost: browsers give an opaque origin no
storage, so the emulator puts an in-memory `localStorage` and `sessionStorage` in place, which are lost
when the app is reopened, and IndexedDB, service workers and cookies don't work. Apps that keep their data
in webxdc updates (most do) test fine; apps that keep settings or drafts locally look freshly installed
after **Reopen app**, and apps built on IndexedDB fail.

With `XDCSTORE_SANDBOX_DOMAIN=sandbox.example.net` each member runs on its own subdomain instead, such as
`k3x9q2-0.sandbox.example.net` for the first member, a real origin like in a messenger: storage works,
survives **Reopen app**, and is separate per member (service workers are refused in both modes: their
pages would have no CSP). **Reset** picks a new random name, so it starts with
empty storage. The name only gives the member its origin; the link still needs the random capability the
review page gets, and on that domain the service serves nothing but the emulator's files, which in turn are
only served there, never on the service's own host. The service refuses to start if the sandbox domain is
set without `XDCSTORE_PUBLIC_URL` or overlaps with the service's host. Cookies aren't part of webxdc and
aren't isolated here: one that an app sets for the whole sandbox domain is visible to the other members and
to later submissions in the same browser, so keep nothing else on that domain. Without the
variable nothing changes, so an instance still needs just one hostname.

**Use a separate registrable domain** (`sandbox.example.net` next to `review.example.org`), never a
subdomain of the service's or the store's domain (not `sandbox.review.example.org`): subdomains of one
domain are the *same site*, so the code under review could set cookies for the whole domain ("cookie
tossing", e.g. to plant a login cookie) and would count as same-site for the login's `SameSite=Strict`
cookie. On a separate domain it is fully cross-site, the way big sites serve user content from a domain
of its own. A subdomain of a domain you already own for something else is fine, if no logins live there.

Set up:

1. **DNS**: a wildcard record for the sandbox domain pointing to the server, e.g. `*.sandbox.example.net`
   `A` (and `AAAA`) to its address.
2. **A wildcard certificate** for `*.sandbox.example.net`. Let's Encrypt issues those only through the DNS
   challenge, so the TLS proxy needs API access to your DNS provider. With Caddy, build it with that
   provider's module from [caddy-dns](https://github.com/caddy-dns) (`xcaddy build --with
   github.com/caddy-dns/<provider>`) and give it an API key limited to that domain if the provider allows:

   ```
   review.example.org {
     reverse_proxy 127.0.0.1:8080
   }
   *.sandbox.example.net {
     tls {
       dns <provider> {env.DNS_API_KEY}
     }
     reverse_proxy 127.0.0.1:8080
   }
   ```

   With Dokku, add `*.sandbox.example.net` as a domain of the service's app, behind a proxy that holds
   that wildcard certificate.

   Don't use per-name certificates (Caddy's on-demand TLS): every Reset makes new names, which would run
   into the certificate authority's rate limits.
3. `XDCSTORE_SANDBOX_DOMAIN=sandbox.example.net` and `XDCSTORE_PUBLIC_URL` set (the member frames then
   only talk to, and may only be framed by, the review page's origin). Keep `Host` as it is in the proxy
   (Caddy does); the service tells the sandbox domain from its own by it.

Try it without GitHub: make a bundle with `node scripts/review/run.mjs --out /tmp/forge/1 --xdc app.xdc
catalog/app.json`, then run with `XDCSTORE_FORGE=local XDCSTORE_LOCAL_DIR=/tmp/forge`. Merges, comments
and commits are written to `/tmp/forge/actions.jsonl` instead, committed files to `branches/`, merged
ones to `main/`.

Rate limits (in memory only, nothing is stored): starting a sign-in, 20 per client and 2000 overall per
15 minutes; registering the app on a Fediverse server we haven't seen, 5 per client, 3 per domain and 500 overall per hour; uploads, 5 per
client per hour and 50 overall per day.

## Login and roles

Nobody has a password here. People sign in with:

- **Delta Chat**, through a [deltachat-loginbot](https://github.com/deltachat-bot/deltachat-loginbot)
  (an OAuth2 provider; run one, or use one somebody runs for you). This repository keeps its own copy in
  `loginbot/`; how to run it is in `loginbot/README.md`. The bot keeps the profile
  name, mail address, key and login chat of everyone who signs in, and its messages go through its mail
  provider, so name it in your privacy policy. Its config gets
  `redirect_uri = <XDCSTORE_PUBLIC_URL>/auth/deltachat/callback`, and its `client_id` / `client_secret`
  go into `XDCSTORE_DELTACHAT_CLIENT_ID` / `_SECRET`. The identity is the OpenPGP key fingerprint
  (`dc:<fingerprint>`, from the bot's `info.id`), not an email address, so a profile with several relays
  is one person. Each code the bot hands out is taken once here.
  Delta Chat accounts can be reviewers and moderators when the bot also confirms the sign-in in the
  browser: this repository's bot has the person type a code from the chat into the sign-in page and then
  answers with `info.confirmed: true`. With a bot that doesn't (the original deltachat-loginbot), Delta Chat
  logins can rate and review but never open the staff tools; list a Fediverse account for staff then.
- **a Fediverse account**. The service asks the server what it runs (NodeInfo), then:
  - Mastodon, Pleroma/Akkoma, GoToSocial, Pixelfed and other Mastodon-API servers: OAuth. The app is
    registered on that server the first time someone from there signs in (`POST /api/v1/apps`, scope
    `read:accounts`) and kept in the `fedi_apps` table. It is registered again after 30 days, or at once
    when the server says it doesn't know it (`invalid_client`). The access token is used once to read the
    account, then revoked.
  - Misskey, Sharkey, Firefish, Iceshrimp and other forks: MiAuth with `read:account`. MiAuth can't tell
    whether the person who confirmed is the one whose browser gets signed in, so a tricked person could
    confirm somebody else's login. These logins can rate and review but never open the staff tools; use
    Delta Chat or an account on a Mastodon-type server for `XDCSTORE_REVIEWERS` and `XDCSTORE_MODERATORS`.
  - Every server has its own callback address (`/auth/fediverse/callback/<server>`), so a hostile server
    can't get hold of a code that another server issued.
  - Identity `fedi:@name@server`. The server name people type is checked: a public host name only,
    every address it resolves to must be public, and the request is pinned to that address, so the
    login can't be used to reach the service's own network. Redirects aren't followed.

Kept per person: name, identity, server, when the account was made and its post count (refreshed at
each login, for spam handling later). No passwords, no tokens from other servers, no IP addresses.

Sessions: this service's pages (review, moderation) use a cookie. The store is static and on another
origin, so a login started there returns to the store with a **store token** and the store's own random value
(so that a link with somebody else's token does nothing) in the URL fragment
(fragments never reach a server log or a Referer header); the store keeps it in localStorage and sends
it as `Authorization: Bearer`. Staff tools only accept the cookie, so a store token can rate and review
but never review submissions or moderate.

Roles: **user** (everyone), **moderator** (written reviews), **reviewer** (app submissions, and
everything a moderator can do). Give them with `XDCSTORE_REVIEWERS` / `XDCSTORE_MODERATORS`; a role from
configuration is applied at each login and at startup, so taking someone off those lists (and restarting)
takes the role away again, open sessions included. A role given by hand (`set_role`) stays until changed
by hand; configuration wins for anyone it lists. Entries are compared the way logins write them
(fingerprints in capitals without spaces, Fediverse handles in lower case), so `dc:8a1d 2c3b …` or
`fedi:@Simon@Fediverse.Example` work too; an entry that is neither is skipped with a warning in the log.

A login is tied to the browser that started it (an `xs_login` cookie, `Path=/auth`, 15 minutes), so
nobody can sign someone else in to their own account by sending them a callback link. Where to go
afterwards (`next`) must be a plain path on this service. Answers from Fediverse servers are read up to
256 kB, and new servers get an app registered at most 5 per client, 3 per domain and 500 overall per hour.

The store shows sign-in when its `<meta name="xdcstore-service">` names this service.

## Download counts

When someone taps **Get**, the store calls `GET /api/downloads/<app>/count`, and the service adds one to that
app's number for the day. Reviewers see the list at `/downloads`: the last 30 days and in total, per app
(each edition is an app of its own). It is meant as a rough signal of which apps people are interested in.

To turn it on, in this order:

1. Set `XDCSTORE_APPS` on the server. Only apps in that list are counted; without it, none are.
2. Make sure that nothing in front of the service saves visitors' addresses, because the privacy policy says they
   are forgotten after an hour. Do this before step 3, and look at the running server, not only at its settings:
   - **Error logs:** Caddy writes the visitor's full address into its log when a request fails, for example while the
     service restarts, also with access logs off. Set its log to leave addresses out. To check, stop the service,
     tap Get, and look for your address in the log (`journalctl`, and `/var/log/syslog` if there is one).
   - **Access logs:** turn them off, or leave addresses out. Behind Caddy, Dokku's nginx logs only `127.0.0.1`, unless it
     is set up to use the real address. To turn its log off: `dokku nginx:set <app> access-log-path off`, then
     `dokku proxy:build-config <app>`.
   - Delete older logs that have addresses. Backups of the server can still contain them until they are overwritten.
3. Set the repository variable `STORE_DOWNLOADS_URL` of the store to the address of this service, and
   `STORE_SERVICE_HOST` to the company that hosts it and its country (the deploy stops without it). Run the deploy workflow.

Step 3 also switches the privacy policy to the text that says downloads are counted, so the page always
matches what the store does. Set the date under "Last updated" in `site/index.html` to that day.

- **Saved:** the app, the day and a number. No addresses, cookies or accounts. To count a client once per app
  and hour, the service holds the address in memory for up to an hour (an IPv6 address as its /64 network).
- **Not counted:** Delta Chat Desktop's own app list, which loads the files directly, and apps shared in a chat.
- **Rough:** it counts taps, not installs. People who share one address count once per hour, and someone with many
  addresses can push a number up. To take out an app's numbers for a bad day, make a backup and then run this on the
  server, with the database from the `/data` volume:
  `sqlite3 xdcstore.sqlite "DELETE FROM downloads WHERE app_id = 'some-app' AND day = unixepoch('2027-01-31') / 86400"`
- If the service is down, Get works as always and the tap isn't counted.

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
