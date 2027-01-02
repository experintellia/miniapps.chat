# The service (`server/`)

It does sign-in (Delta Chat, Fediverse), star ratings, written reviews and their moderation, synced favourites, app lists, the review
of apps, and download counts.

One binary (Rust) with an SQLite file. Everything people *read* in the store stays static, so if the
service is down, browsing still works. Nothing in the code
assumes a domain. The examples here use `store.example` for the store and `review.store.example` for this service;
put in your own.

Setting up a whole store, from the fork to this service: [SELF-HOSTING.md](SELF-HOSTING.md). Using the team pages:
[RUNNING.md](RUNNING.md).

## Run it

```sh
cd server
cargo build --release
XDCSTORE_PUBLIC_URL=https://review.store.example XDCSTORE_STORE_ORIGINS=https://store.example \
XDCSTORE_REVIEWERS=fedi:@you@your.server \
GITHUB_REPO=owner/data-repo GITHUB_APP_ID=123456 GITHUB_APP_PRIVATE_KEY_FILE=/etc/xdcstore/app.pem \
GITHUB_WEBHOOK_SECRET=... XDCSTORE_DATA=/var/lib/xdcstore \
./target/release/xdcstore
```

| variable | default | meaning |
|---|---|---|
| `XDCSTORE_LISTEN` | `127.0.0.1:8080` | put a reverse proxy with TLS in front (Caddy, nginx) |
| `XDCSTORE_LINKS_URL` | the service's address | e.g. `https://my.store.example`: another host of this service, which [links for others begin with](#a-host-for-links) |
| `XDCSTORE_PUBLIC_URL` | | e.g. `https://review.store.example`; with https, cookies are `Secure` |
| `XDCSTORE_NAME` | host of the first store origin | the store's name on this service's pages and on the permission screen people see on their Fediverse server; set it to the same as the site's `STORE_NAME` if that isn't the store's domain. After a change, the service registers under the new name at the next sign-in from each server |
| `XDCSTORE_DATA` | `data` | SQLite database and cached review bundles |
| `XDCSTORE_STORE_ORIGINS` | | comma-separated origins of the store; a login started there returns there with a store token |
| `XDCSTORE_REVIEWERS` | | comma-separated login identities that get the reviewer role: `dc:<key fingerprint>` for Delta Chat (with a bot that confirms the sign-in, see below) or `fedi:@simon@fediverse.example` for an account on a Mastodon-type server |
| `XDCSTORE_MODERATORS` | | the same for the moderator role |
| `XDCSTORE_DELTACHAT_URL` | | base URL of a deltachat-loginbot; with `_CLIENT_ID` and `_CLIENT_SECRET` turns on Delta Chat login |
| `XDCSTORE_FEDIVERSE` | on | `0` turns Fediverse login off |
| `XDCSTORE_EXPORT_DIR` | `<data>/public` | where the static JSON (rating averages, published reviews) is written |
| `XDCSTORE_EXPORT_SECS` | `300` | how often to write it, when something changed |
| `XDCSTORE_EXPORT_HOOK` | | shell command run in the export folder after each export, e.g. an rsync or CDN upload; retried next round if it fails |
| `XDCSTORE_DELETE_UNUSED_DAYS` | `730` | accounts nobody signed in to for this many days are deleted, once a day, as if their owner had deleted them; `0` keeps them |
| `XDCSTORE_APPS` | `<first store origin>/apps.json` | the store's `apps.json` (URL or file path; for a store in a subfolder set the URL, which also tells where the store's pages are); only apps listed there can be rated, and it turns on [download counts](#download-counts). Unset with no store origin: any app id can be rated, no downloads are counted |
| `XDCSTORE_INSECURE_FEDIVERSE` | | tests only: Fediverse login over plain http to local mock servers |
| `XDCSTORE_FORGE` | `github` | which forge adapter: `github`, `forgejo` or `local` |
| `XDCSTORE_MONACO_DIR` | | serve the code editor from here (`monaco-editor/min`) instead of the copy the service fetches from jsDelivr once and checks against known hashes |
| `XDCSTORE_LOCAL_DIR` | | for `local`: folder of review bundles, one per pull request number |
| `XDCSTORE_SUBMIT` | | who can send new apps and changes of their apps from `/developer` (the service opens the pull request): `reviewers`, or `1` for everyone who can sign in. Empty: nobody |
| `XDCSTORE_STAFF_PASSKEYS` | on | reviewers and moderators need a [passkey](#passkeys-for-the-team-pages). `0` turns that off; then a sign-in on the service's own `/login` is enough. Everyone can still sign in with a passkey |
| `XDCSTORE_SANDBOX_DOMAIN` | | optional, e.g. `sandbox.example.net`: run each emulator member on its own subdomain of this **separate** domain, so apps get real storage (see [The emulator's sandbox domain](#the-emulators-sandbox-domain)) |
| `XDCSTORE_LIVE_MAX` | `300` | [live connections](#live-connection) at the same time, `0` for none |
| `XDCSTORE_TRUST_PROXY` | | `1` behind a reverse proxy: take the client address for rate limits from `X-Forwarded-For` |
| `GITHUB_REPO`, `GITHUB_BRANCH` | `main` | the repository with the app data |
| `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` or `_FILE` | | the GitHub App |
| `GITHUB_WEBHOOK_SECRET` | | the app's webhook secret |
| `GITHUB_TOKEN` | | development only, instead of an app |
| `FORGEJO_URL` | | for `forgejo`: address of the server, e.g. `https://forge.example` |
| `FORGEJO_REPO`, `FORGEJO_BRANCH` | `main` | the repository with the app data there, `owner/name` |
| `FORGEJO_TOKEN` | | access token of the store's bot account, see [Forgejo](#forgejo) |
| `FORGEJO_WEBHOOK_SECRET` | | the webhook's secret |

On a VPS (a small Hetzner one is plenty): a system user, the binary, a systemd unit with these variables
in an `EnvironmentFile`, and Caddy for TLS (`review.store.example { reverse_proxy 127.0.0.1:8080 }`).

## Container image

`server/Dockerfile` builds the service as an image (build from the repository root:
`docker build -f server/Dockerfile .`). It runs as user 1000, keeps everything in the `/data` volume
(database, cached review bundles, the editor's files), listens on port 8080, stops cleanly on SIGTERM and
has a health check (`xdcstore healthcheck`, which calls `/healthz`). `server/app.json` gives Dokku the same
health check for zero-downtime deploys.

The **Service image** workflow (`.github/workflows/service-image.yml`) builds the image for amd64 and arm64
and pushes it to `ghcr.io/<owner>/miniapps-api` (or the `SERVICE_IMAGE` variable), tagged with the full
commit SHA and `latest`. Make the package public once after the first build (the package's settings on
GitHub → Change visibility), so the server can pull it.

Once the variable `DEPLOY_HOST` is set, it runs by itself after every merge to `main` that changes what goes
into the image: `server/`, `site/submit/`, `site/polished.json` or `.dockerignore`. It runs the
tests for that commit while it builds the image. If the tests fail, the image gets no tag, nothing is deployed and
the service keeps running as it was; after a test that failed by chance, use **Re-run failed jobs** on that
run. Without `DEPLOY_HOST`, as in a new fork, a merge builds and deploys nothing.

It can also be started by hand (Actions → Service image → Run workflow), for the first image or to deploy
again. That skips the tests, and it deploys only with **deploy** ticked and from the default branch.

To deploy, it makes one SSH call to the server that sends nothing but that tag. The server does the rest:
limit the key there to a forced command that pulls `<image>:<tag>`, checks it and deploys it, so a leaked
key can do nothing else. Set the variables `DEPLOY_HOST`, `DEPLOY_HOSTKEY` (the server's host key from
`ssh-keyscan`, checked) and optionally `DEPLOY_USER` (default `ci`), and the secret `DEPLOY_KEY`. The deploy
job uses the `production` environment: add required reviewers there if every deploy should wait for
someone's OK.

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

## Try it without GitHub

Make a bundle with `node scripts/review/run.mjs --out /tmp/forge/1 --xdc app.xdc
catalog/app.json`, then run with `XDCSTORE_FORGE=local XDCSTORE_LOCAL_DIR=/tmp/forge`. Merges, comments
and commits are written to `/tmp/forge/actions.jsonl` instead, committed files to `branches/`, merged
ones to `main/`. For the team pages set `XDCSTORE_PUBLIC_URL=http://localhost:8080` and open that address
(passkeys don't work on `127.0.0.1`), or `XDCSTORE_STAFF_PASSKEYS=0`.

## Rate limits

In memory only, nothing is stored: starting a sign-in, 20 per client, 100 per IPv6 /48 and 20,000 overall per
15 minutes; registering the app on a Fediverse server we haven't seen, 5 per client, 3 per domain and 500
overall per hour; submissions, 5 per account per hour and 10 per client per day, with at most
5 open or waiting ones per account (how many can wait in all: [SUBMISSIONS.md](SUBMISSIONS.md#a-first-look-before-anything-is-public)); sending the form at all, 40 per account and 60 per client per hour, and 2 files at the same time per account and per
client (10 overall; one that sends nothing for 20 seconds is dropped); changes to an open submission, 30 per
account per hour; claims, 20 per account, 40 per client and 300 overall per hour; questions to reviewers about an app,
10 per account and 20 per client per day; questions to the forge for the developer pages, 120 per account and 600 overall per hour;
the developer pages' API, 600 requests per client per hour.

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
  browser: this repository's bot asks for a code from the chat and then
  answers with `info.confirmed: true`. With a bot that doesn't, such as the original one, Delta Chat
  logins can rate and review but never open the staff tools.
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
but never review submissions or moderate. The team pages also need a [passkey](#passkeys-for-the-team-pages).

Roles: **user** (everyone), **moderator** (written reviews), **reviewer** (app submissions, and
everything a moderator can do). Give them with `XDCSTORE_REVIEWERS` / `XDCSTORE_MODERATORS`; a role from
configuration is applied at each login. Taking someone off those lists and restarting
takes the role away again, open sessions included. A role given by hand (`set_role`) stays until changed
by hand; configuration wins for anyone it lists. Entries are compared the way logins write them
(fingerprints in capitals without spaces, Fediverse handles in lower case), so `dc:8a1d 2c3b …` or
`fedi:@Simon@Fediverse.Example` work too; an entry that is neither is skipped with a warning in the log.

Someone without a role who signs in on the service's own `/login` ends up in the store (the first of `XDCSTORE_STORE_ORIGINS`), signed
in there too: the store's tab gets its token from `GET /auth/session`. “‹ Store” on the service's pages does the same. If a staff page sent
them to `/login`, they land on `/account` instead, which says that they have no role and shows the identity to put into
`XDCSTORE_REVIEWERS` or `XDCSTORE_MODERATORS`. A sign-in from a store whose address isn't listed leaves a warning with that address in
the log.

**One sign-in for both sides:** whoever is signed in in the store opens the service's pages without signing in again
(`server/src/login/open.rs`). The store sends its token to `POST /api/open` with `{"next": "/developer"}` and gets the address of a one-time code
(`/auth/open?code=…`, 60 seconds). It works only in the browser of that sign-in (the `xs_browser` cookie) and only for the service's own
pages. A page opened some other way, such as from a bookmark, leads through the store (`#xs_open=<page>`) if this browser is signed in there. Signing in as somebody
else on the service's pages ends the sign-in that was in that browser. Inside Delta Chat the links open in the browser, which has its own sign-in.

**With a typed code:** inside Delta Chat on an iPhone, the browser can't bring a sign-in back to the store
([why](delta-chat-xdc-handling.md#signing-in-there)). There the store asks for a sign-in itself and the person types a six-digit code into it
(`server/src/login/handoff.rs`):

1. `POST /api/signin` with `{"kind": "deltachat"}` or `{"kind": "fediverse", "instance": "…"}` answers `{"secret", "url"}`. The store opens the
   `url` and keeps the `secret`, which is never part of the link.
2. Delta Chat: the `url` is the bot's invite link, and the bot sends its code into the chat. The service talks to the bot in the place of a
   browser. Fediverse: the person signs in in the browser and lands on `/auth/code`, which shows a code once they ask for it.
3. `POST /api/signin/finish` with `{"secret", "code"}` answers `{"token"}`, a store token. A wrong code gets 403 with `tries_left`, the same
   answer as when nobody used the link yet, and a sign-in that is over gets 410.

Such a link can be passed on, but whoever opens it only gets a code that works together with the secret, so the person who sent it
would also have to be told the code. Five tries, one use, 15 minutes to sign in and 10 minutes for a code of `/auth/code`. Open
sign-ins are in the database until then (expired ones are deleted every 15 minutes), so an update of the service doesn't end them. A restart of the login bot does.

What no typed code can prevent: a fake store could ask for a Fediverse sign-in itself and talk somebody into typing the code there. It would
get a store token, never the staff tools. That is why the page with the code says where to type it and to tell it to nobody.

**With signed requests:** Delta Chat on Android loads everything there itself, as a GET without the store's headers, and writes addresses into
its log. So a token can't be sent, and nothing secret may be in an address. There the store makes a P-256 key pair in the web view
whose private half can't be read out, one per sign-in, and signs each request (`server/src/signed.rs`):

1. `GET /api/signin/open?key=…&kind=…&instance=…` starts a sign-in with a typed code for the public key, which takes the place of the `secret`.
2. `GET /api/signed?key=…&call=…&sig=…` is a request. `call` is base64url JSON `{"n", "t", "m", "p", "b"}`: a number that counts up, the time in
   seconds, and the method, path and body to call here. The signature is over `xdcstore signed request 1`, the service's address, the key and
   `call`, one per line. The typed code goes to `/api/signin/finish` this way.

Each number works once, and a request for 10 minutes, so an address from the log is no use. It can only read `/api/me`, `/api/favourites` and
`/api/lists`, and sign out (`may` in `signed.rs`), always as an ordinary user. Answers are cut to what the store shows (`shown`), because Delta Chat keeps them for weeks. To allow more, add it there, and keep in mind that what is sent
ends up readable in Delta Chat's log. Answers always have status 200, because Delta Chat hides others, and say `{"status", "body", "now"}`. Both addresses refuse
requests that a browser sends for a website.

Against links that sign somebody in without their wish, `/auth/session` only answers a listed store, next to the tab's own random value and only for
the service's cookie. Logins that end on the service's own pages only start from its `/login` (a value in its forms and in a `SameSite=Strict`
cookie); any other link to `/auth/…` without `return_to` leads to `/login`.

Signing out on the service's pages (`POST /logout`) or in the store (`POST /api/logout`) signs that browser out of
both, and no other device: every session notes a random value of the browser it started in (the `xs_browser` cookie,
as long as a store token lives, used for nothing else). Sessions from before that value end alone.

A login is tied to the browser that started it (an `xs_login` cookie, `Path=/auth`, 15 minutes), so
nobody can sign someone else in to their own account by sending them a callback link. Where to go
afterwards (`next`) must be a plain path on this service. Answers from Fediverse servers are read up to
256 kB, and new servers get an app registered at most 5 per client, 3 per domain and 500 overall per hour.

The store shows sign-in when its `<meta name="xdcstore-service">` names this service. The Pages deploy fills it
from the repository variable `STORE_SERVICE_URL` (with `STORE_SERVICE_HOST`; see `scripts/set_service.py`), so the
repository itself, and every fork, stays unconnected. Sign-in, ratings and reviews then show for everyone. While
`<meta name="xdcstore-beta" content="on">` (the default), only the way to submit an app is a beta: it only shows in a
browser that opened the store with `?beta=1`, and stays on there until `?beta=0`. Empty the meta tag to show it to
everyone. The beta only hides the buttons, and anyone who knows the parameter can join. Who can really send apps is up to
`XDCSTORE_SUBMIT`: set it to `reviewers` to try it first.

### Passkeys

Anyone can add a passkey under **Your account → Passkeys** (`/passkey` on this service) and then sign in with it alone, in the store and here (`server/src/passkeys.rs`).
Accounts are still made with Delta Chat or the Fediverse only, and that way keeps working. Adding the first passkey needs such a sign-in from the last
10 minutes; people whose server only has MiAuth (Misskey type) can't add one, because that sign-in can be phished. Removing one needs a passkey or a sign-in from the last
10 minutes and signs the account out in all other browsers, so somebody who got their account back can throw out a passkey that isn't theirs.

The service asks the device to check that it's really the person (PIN, fingerprint, screen lock) but doesn't insist, because 1Password's browser add-on can't do that
everywhere. Such a passkey counts like any other, for the team pages too, so whoever gets at a reviewer's unlocked password manager can review. They can't take over for good: changing passkeys or the backup code, giving roles and deleting the account of somebody from the team then also need a sign-in on `/login` from the last 10 minutes. A passkey that was checked when it was
added needs the check every time.

A new passkey gets a name from its model number (AAGUID), if `server/static/passkey-names.js` knows it, like "1Password, added on Linux", else from how it
connects, like "Security key (USB), added on Linux". We don't ask for attestation, so the number isn't proven, and older browsers leave it out for security keys.
Everybody can rename their passkeys.

### Passkeys for the team pages

Reviewers and moderators need a passkey next to their sign-in, whichever side they signed in on. Signing in with a passkey alone is enough too. It opens `/review`, `/moderate`,
`/claims` and `/downloads` for 12 hours in that browser. Giving roles, changing passkeys and deleting the account of somebody from the team who has some need one used in the last 10 minutes. `/passkey` has everything about them:

- **The first one** needs a sign-in with Delta Chat or the Fediverse on `/login` from the last 10 minutes; a sign-in that came from the store isn't enough. Until somebody has added one,
  that sign-in alone is enough to do so. Reviewers see under **People** who has none yet.
- **Passkeys from before the role** only sign in. They don't open the team pages until they are used once on `/passkey` after such a sign-in, where the ones
  somebody doesn't know can be removed. Otherwise whoever had the account for a moment could add one and wait for the role.
- **The backup code** is shown once, with the first passkey. After a new sign-in on `/login` it allows adding one passkey, and is then replaced.
- **Everything lost:** whoever runs the server resets the account, which also signs it out everywhere. In the container:
  `xdcstore reset-passkeys fedi:@name@server` (or `dc:<key fingerprint>`), with Dokku `dokku enter <app> web xdcstore reset-passkeys …`.

Passkeys belong to the host of `XDCSTORE_PUBLIC_URL`: changing that host makes all of them useless, so reset them then. They need https and a domain name
(or `http://localhost`); without that the team pages stay closed and the log says so. Accounts with a role aren't deleted for being unused, because
a role from the configuration would come back without its passkeys.

## Ratings and the static export

One star rating (1 to 5) per account per app of the store's `apps.json` (reloaded every 10 minutes);
rating again replaces it. Each vote also keeps what was known about the account when it voted: its
server, and when it was made and its post count as of its latest sign-in (they are read at sign-in, not
at each vote). No IP addresses.
Every vote counts the same for now; weighting and caps per server come later and only change
`Db::summaries`. Moderators can read the raw votes at `GET /api/moderation/votes`.

The store never asks the service for averages. Every few minutes, when something changed, the service
writes `ratings.json` into the export folder (`generated_at` only changes when the numbers do):

```json
{ "generated_at": 1797600000, "apps": { "md-docs": { "count": 2, "average": 3.0, "histogram": [0, 1, 0, 1, 0] } } }
```

Put that folder on the CDN (with `XDCSTORE_EXPORT_HOOK`), or let the CDN fetch it from `/public/` on the
service (served with `Access-Control-Allow-Origin: *`). The store reads it from
`<meta name="xdcstore-public">`, or from `<service>/public` when that meta tag is empty. If the service
is down, the store shows the last averages only if that meta tag names a copy elsewhere.

API for the store (bearer token): `GET /api/ratings/mine`, `PUT /api/ratings/{app}` with
`{"stars": 1..5}` (404 for an app that isn't in the store), `DELETE /api/ratings/{app}`. 200 rating
changes (including removals) per person per hour.

## Favourites

Without an account, favourites are only in the browser. For someone who is signed in, the service keeps them too, so they
are the same on every device. Only their owner can read them, and whoever has the owner's [store address](#personal-store-address):
they are in no export and on no staff page. They are plain app ids per account (table `favourites`).

API for the store (bearer token); every call answers `{"sync": true, "version": 12, "apps": ["md-docs", …]}`:
- `GET /api/favourites`
- `POST /api/favourites` with `{"add": [ids], "remove": [ids]}`. Changes instead of the whole list, so two devices don't
  undo each other. At most 1000 per account.
- `PUT /api/favourites` with `{"sync": bool}`, the switch "Sync favourites" in the store's "Your account", on by default. Off deletes the
  saved favourites, and nothing is saved until it is on again.

300 changes per person per hour.

- **First sync after signing in:** the device adds its favourites to the account. After that the account's list counts.
- **Without a connection:** changes wait on the device (`xs_fav_pending` in local storage).
- **Signing out** takes synced favourites off the device. They stay there when a sign-in runs out, when syncing is turned off, and when the
  account is deleted.
- **Another account on the same device:** the earlier account's favourites go off it and aren't added to the new one, also if the earlier
  sign-in had ended. Only changes that were never sent go to the new account, because they are saved nowhere else.

## App lists

People who are signed in make lists of apps: a name, a note and an order of their own (table `lists`). Only their owner can read them, and whoever
has the owner's [store address](#personal-store-address) or the [link of a list](#sharing-a-list). They are in no export, and staff only see a shared
list that somebody reported. Without an account there are none.

API for the store (bearer token); every call answers `{"version": 3, "lists": [{"id": 1, "name": "…", "note": "", "apps": ["md-docs", …]}]}`, with `link` (its key) for
a shared list and `blocked` for one that moderators turned off:
- `GET /api/lists`
- `POST /api/lists` with `{"name": "…", "note"?: "…", "add"?: [ids]}`. The answer also has the new list's number as `made`.
- `PUT /api/lists/<id>` with any of `name`, `note`, `add`, `remove` and `order` (ids). Changes instead of the whole list, so two devices don't undo
  each other: apps that a new order doesn't know go to the end.
- `DELETE /api/lists/<id>`

At most 20 lists per account, 100 apps per list, 60 characters in a name and 200 in a note; 600 changes per person per hour. Lists hold app ids only, so
a new version shows by itself, and an app that leaves the store stays in the list, marked, until its owner removes it. Changes need a connection;
the store says so when one wasn't saved. Signing out takes the lists off the device.

### Sharing a list

Each list can have one link, for children, grandparents or a group. It opens a small store with only these apps (`site/list/`): large, without search,
sign-in or a way into the whole store. It is no parental lock, and the share page says so. The link has a random key of its own (128 bits,
`lists.link_key`), which reads that one list and doesn't say whose it is.

| For | Address | What happens |
|---|---|---|
| Phones, browsers | `<service>/list/<key>`, or on the [host for links](#a-host-for-links) | shows the small store, which asks for `GET /list/<key>/list.json`. Also as Delta Chat's App Picker URL |
| Delta Chat Desktop | the same | Desktop adds `/xdcget-lock.json` and gets only these apps. It sorts them by release date |
| Older links | `<store>/list/#<key>` | the same page from the store. Doesn't work on Desktop |

- `POST /api/lists/<id>/link` (bearer token) makes a link or replaces it, which ends the old one. `DELETE` turns it off. 50 new links per person per day.
- `POST /list/<key>/report` with `{"reason": "abusive" | "personal-data" | "spam" | "other"}` needs no account. 10 per client and 2000 overall per day.
  Only numbers are saved (table `list_reports`), until a moderator decides. Inside Delta Chat on Android the page can't send anything, so it opens the browser.
- **Moderators** find reported lists under "Lists" on `/moderate`, without their owner: `GET /api/moderation/lists`, and `POST /api/moderation/lists/<id>`
  with `{"action": "keep" | "off" | "on"}`. After `off`, the owner can't make another link for that list, and sees why.
  The list stays on the page under "Turned off", so that `on` is possible later. Known limit: the owner can make a new list with the same text and share that.
- **Changes** by the owner show when the page is opened, or looked at again after a minute. Deleting the list or the account ends the link, and so does
  the end of an account that nobody used for 24 months.
- **Logs:** the service leaves the key out of its own log, like the key of a store address. The same goes for access logs in front of it.

## Personal store address

For Delta Chat on desktop, where [signing in doesn't work](delta-chat-xdc-handling.md#signing-in-there), and for phones without signing in: an address that people make
in "Your account" and put into Delta Chat as the App Picker URL. It holds a random key (256 bits, `users.address_key`) that can only read the
account's favourites and [lists](#app-lists). It says nothing about whose they are, and it is no sign-in.

With a [host for links](#a-host-for-links) there is one address, `<links>/my/<key>`. It shows the store, and Desktop adds
`/xdcget-lock.json`. Without one there are two, which keep working in any case:

| For | Address | What happens |
|---|---|---|
| Phones | `<store>/#my=<key>` | the store takes the key out of its address, and asks for `GET /my/<key>/favourites.json` |
| Desktop | `<service>/my/<key>` | Desktop adds `/xdcget-lock.json` and gets the store's list with the favourites on top, marked with a ♥. It knows no groups, so it can't show lists |

API for the store (bearer token), each answers `{"key": "…", "link": "…"}`, both null if there is none, and no `link` without a host for links: `GET /api/address`, `POST /api/address` for a new key, which ends
the old one, and `DELETE /api/address`. 20 changes per person per day. Deleting the account ends the address too.

- **Anyone with the address** can see the favourites and lists until it is replaced. The page says so.
- **Logs:** Delta Chat Desktop can't send a header, so the key is in the path. The service leaves it out of its own log. Keep addresses out of the
  access logs in front of it, or turn them off (see [Download counts](#download-counts)).
- **In the store** these favourites are never mixed into the device's own list or sent to an account, so nobody can change somebody's list with a link.
- **Made-up dates:** Desktop always sorts by release date, so favourites get one a year ahead. It only uses the date for that and shows it as
  "Published"; the description has the real one.
- **Delays:** Delta Chat keeps an answer for an hour, and then shows it once more while it asks again. The store on a phone gets around that, Desktop can't.

## A host for links

`XDCSTORE_LINKS_URL=https://my.store.example` is a second host of this service, for links that people send around or put into Delta Chat:
`/list/<key>` for a [shared list](#sharing-a-list) and `/my/<key>` for a [personal store address](#personal-store-address). Point its DNS at
the same server, get a certificate for it, and hand its requests to the service with their `Host` header.

- **Only these pages** are served there. The team pages, the sign-in and the API aren't, and none of our cookies are ever set there.
- **The store at `/my/<key>`** is the store's own `index.html`, loaded at most once a minute. Scripts, styles, pictures and apps come from the store, which
  has to allow other origins to read its files (GitHub Pages does). `<html data-store>` tells `app.js` where the store is. Because those scripts
  come from another place than this service, they may only run on this host, and not next to the team pages.
- **The key** is in the path. The pages send no referrer, so the store's host doesn't see it. Keep access logs off for both hosts of the service, or leave
  paths and queries out of them: a sign-in at a personal store address has the key in its `return_to`.
- **Sign-ins** may return to `/my/<key>` there, but never to a shared list, where the texts are somebody else's.
- **Changing the host later** breaks the links that are already around.

## Live connection

`GET /api/live` (bearer token) stays open and says which of the account's lists changed, so a change on one device shows on
the others right away. They are server-sent events with version numbers, never what is in a list: `data: {"favourites": 12, "lists": 3}` at
once, then after every change. The store compares them with what it has and fetches the list if it is newer. It knows the
favourites and the [app lists](#app-lists), all of them as one; the top of `live.rs` says what another one needs.

- **When:** one connection for each store that is on the screen, signed in. It ends when the store is hidden or the person
  signs out.
- **Without it** (an older service, too many connections, a proxy in the way) the store tries again after 1 to 128 seconds, at a
  random time, and looks for changes when it comes back to the screen.
- **Limits:** 10 per account, 40 per network address (an IPv6 address counts as its /64 network), `XDCSTORE_LIVE_MAX` overall. Above
  that the answer is 503. Addresses are only in memory, and only while the connection is open.
- **Cost:** in a local test, 5000 open connections took 60 MB of memory and half a percent of one processor core in the service.
  Each one sends a few bytes and reads one row every 25 seconds.
- **The proxy** in front must pass on answers as they come and allow 25 seconds of silence. Caddy and nginx do with their normal settings. Each connection
  takes two of nginx's `worker_connections`, which are only 768 per process on Debian and Ubuntu: raise that before you raise
  `XDCSTORE_LIVE_MAX`.

## Written reviews and moderation

Someone writes a review together with their stars (`PUT /api/reviews/{app}` with `{"stars", "body"}`,
up to 2000 characters, 20 per person per day). Nothing is public until a moderator published it; an edit
goes back to the queue, and until a moderator publishes it the store keeps showing the version approved
last. Readers can report the version the store shows (`POST /api/reviews/{id}/report`, reasons spam /
abusive / off-topic / personal-data / other), which puts it in front of a moderator again (not your own
review; reporting again after a moderator kept it doesn't reopen it). Reports stay through an edit as long
as the version they are about is shown. Authors see the status of their reviews (`GET /api/reviews/mine`,
with `published` and, while an edit waits or wasn't published, `public_body`), and when something wasn't
published or was taken down, the reason and the moderator's note. Deleting a review removes every version.

Published reviews go into the export as `reviews/<app>.json` (name, stars, text, date, helpful count),
most helpful first, and `ratings.json` gets a `reviews` count per app so the store only fetches files
that exist. The Fediverse handle and a link to the profile (`profile`, `https://<server>/@<name>`) are only
exported when their owner turned on "Link my Fediverse profile" in the store's profile
(`PUT /api/me {"show_handle": true}`, off by default), and never for a review written as Anonymous; moderators
always see the account. Delta Chat accounts have no handle, only a name, and the key fingerprint is never shown.

The name on a review is the one its author chose in the store's profile (`PUT /api/me {"nickname": "…"}`, up to
60 characters; `""` for Anonymous), or else their Delta Chat or Fediverse name. It is saved with each version of
the review, so a new name reaches the store only with the next review or edit, which a moderator reads first.
Moderators see the account's own name next to a chosen one, and a warning when a name looks official (such as
"moderator" or "miniapps"; the list is `LOOKS_OFFICIAL` in db.rs), like a handle (`@`) or a web address.
"Anonymous" is `ANONYMOUS` in db.rs; typing that word counts as Anonymous, so it never comes with a profile link.
A Delta Chat profile without a name has an empty name here, and its reviews show Anonymous; moderators see the
start of its key instead.

Readers can mark a published review as helpful, once each and not their own
(`POST /api/reviews/{id}/helpful {"on": bool}`, `GET /api/helpful/mine`). Each vote is kept with who and
when; moderators see how many helpful votes an author gave, as one more sign of a real person.
Replies from developers are an idea for later and not built.

People can delete their account in the store's profile ("Delete my account…", then a second tap;
`DELETE /api/me`). That removes their favourites, lists, ratings, reviews (with the helpful votes and reports on them),
the helpful votes and reports they gave, which apps they manage, their claims and which submissions they sent, their "link my profile" choice, their chosen name and all their sessions. The
public files are written again in the next export round, so the store and CDN copies lose them within
`XDCSTORE_EXPORT_SECS` plus the CDN's cache time. Reviews they moderated stay, without their name. The
account row itself stays as "Deleted account" with nothing that identifies the person, so its number is
never given to someone else (the log and the record of who approved an app name accounts by number).
Review numbers are never reused either. Signing in again later starts a new account.

The service's log names accounts by their number only (sign-ins, moderation decisions, role changes), never
by name, handle or key fingerprint. How long the log is kept is up to the host: with Docker or Dokku, set the
log driver's rotation (for example `max-size` and `max-file`) to match the privacy policy.

The moderation page is `/moderate` (moderators and reviewers, cookie sign-in):
- **Waiting**: new and edited reviews, oldest first. Each shows the stars, the app, the text and the
  author: server, account age, post count and their earlier reviews here, with young accounts, few posts
  and earlier rejections highlighted. Publish, or don't publish with a reason and an optional note.
  Someone with several waiting reviews gets one row that opens, and the list holds only the first few of each
  person (`?user=<id>` has them all), so nobody can bury the others. "Reject all" turns down what that person
  has waiting, with one reason and one Undo (`POST /api/moderation/users/{id}/reviews` with `{"action":
  "reject"|"reopen", "reviews": [{"id", "updated_at"}], "reason"?, "note"?}`); it answers with the numbers it
  was `done` for and leaves alone what was edited or decided since the page loaded it.
  Marks also point out links, the same text sent again, and many young accounts from one Fediverse server
  (`signals` in the queue, `add_signals` in db.rs). They are hints for moderators: nothing is decided by them,
  and neither the store, the public files nor the author's own list has them.
- **Reported**: shown reviews with open reports. Keep published (closes the reports) or take down. While an
  edit of it waits, the card is about the shown version (`"public": true`, with its `public_at` as
  `updated_at`), and the edit stays in Waiting; an edit shows what changed from the shown version.
- **Decided**: everything decided, newest first, to change a decision.
- Decisions (`POST /api/moderation/reviews/{id}` with `{"action": "approve"|"reject"|"reopen",
  "updated_at", "reason"?, "note"?}`) carry the review's `updated_at` as the moderator saw it and fail
  with 409 if the author edited it since. Reviewers may decide on their own reviews (the card marks
  them), moderators may not, and reports about your own review are for somebody else, unless nobody
  else can moderate (403 otherwise). `reopen` is Undo, once: it puts back the status, reason and shown
  version from before the moderator's last decision and reopens the reports that decision closed. `GET /api/moderation/queue?limit=0` returns just the counts.
- **Votes**: the newest star ratings with what was known about each account, and votes per server.
- **People** (reviewers only): give and take the moderator and reviewer roles. Nobody can change their
  own role. A role from `XDCSTORE_REVIEWERS` / `XDCSTORE_MODERATORS` comes back at the next sign-in; the
  answer then has `configured_role` and the page says so.

## Developer pages

`/developer` is for everyone who can sign in, apart from the staff pages (cookie sign-in, so a store token doesn't
open it). The store's profile links to it as "Your apps", while `xdcstore-beta` is `on` only in a browser that opened the store with `?beta=1`. A developer finds there:

- **Their apps**: the version in the store, updates and changes waiting for review, downloads (30 days and in total), the rating,
  the published reviews, and what is missing for the [Polished badge](POLISHED.md), with why and how from `site/polished.json`.
- **Claim an app** (`/developer/claim`), for apps that are in the store already, see below.
- **Submissions**: each with its steps (sent, checked, reviewed, in the store), the problems the checks found, the reviewer's
  answer, and buttons to change it, check it again or withdraw it. This comes from the pull request and its review bundle.
- **Submit an app** or change a store page, for those whom `XDCSTORE_SUBMIT` lets in: the form of `site/submit/`.

What the pages show comes from `XDCSTORE_APPS` and the files next to it. Download numbers are only shown to the app's
developer and to reviewers.

### Claiming an app

Each account gets a code such as `xdc-claim-…`, valid for a week and only for that account. There are two ways to prove an app:

- **Account description**: put the code into the description (bio) of the GitHub, Codeberg or other
  Forgejo account that the source code link
  of the app belongs to, also an organisation's. This proves all apps of that account.
- **A file**: put `xdc-claim.txt`, with the text the page shows, at the top of the repository's default branch. This proves the
  apps from that repository. The file says what it allows, so nobody merges it without knowing.

The claim counts at once, and the code can be removed afterwards. Names of deleted accounts can be taken by others, so the
service also checks that the repository is older than the version in the store, and that the release of that version still has the
store's file: uploaded when the version came out, with the same checksum (or the same size, where the host tells no checksum). For the account
description, the account has to be older too, and the repository has to belong to it today (it may have been renamed or given
away). Every app that the claim covers is checked like this; the ones that fail are left out, and the page names them. If the chosen one
fails, or the source is somewhere else, the developer can **ask a reviewer** with a note.

Reviewers see requests and all claims at `/claims`, and can confirm, decline and end them. After a reviewer took an app away, nobody
can claim it with a code anymore, only through a reviewer, and its former developer can't change what they sent for it. Several accounts can manage one app.
Whoever sent a new app from `/developer` manages it once it is in the store. Nobody proved that the source is theirs then, so `/claims`
marks these as *Not proven*.
The service calls `api.github.com`, `codeberg.org` and the other [Forgejo servers](SUBMISSIONS.md#forgejo-servers) on the store's list
for this. It reads the list from `XDCSTORE_APPS`, where the build writes it, so a new server counts here once the store is built again.
Servers other than Codeberg are only asked at public addresses and without following redirects. Whoever runs such a server can make up
accounts, dates and sizes, and so claim any app whose source is there. That is accepted: they control that source and its releases anyway. With a GitHub App set up, it uses the App's token on GitHub, because
without one an address may only ask 60 times an hour.

What a claim allows: seeing the numbers, and proposing a new store page. It never changes the store by itself. A change is a pull
request that a reviewer approves, see [SUBMISSIONS.md](SUBMISSIONS.md#changes-by-an-apps-developer).

### Website and donation link

On `/developer/links`, developers set a website and a donation link for their page in the store (`#developer/<name>`). The donation
link also shows with each of their apps.

- **Who:** only accounts that proved the whole GitHub or Forgejo account with its description, or that a reviewer confirmed for an app from it. A file in
  one repository isn't enough, because others can have access to it; the page then offers the other proof.
- **Review:** new links wait in the database and nobody but reviewers sees them, at `/claims`. Accepting publishes them, declining deletes them, and
  the developer sees the note. Removing a link needs no review and counts at once, also when a new one is sent with it. Reviewers can also take public links off a page.
- **Several accounts:** links belong to an account, such as `github.com/example`. Somebody who proved several accounts enters the
  links once for all of them, or different ones for each.
- **Same name elsewhere:** if a developer's page has apps of two accounts with the same name, accounts with the same links share one row of
  buttons. Otherwise the page has a part for each, because they can be different people. If several people prove the same account, the links accepted last count.
- **End:** when the claim ends, or the store account is deleted (also after `XDCSTORE_DELETE_UNUSED_DAYS` without a sign-in), the links go too. They also
  stop showing when none of the account's apps is in the store anymore or the app moved to another account.

The store reads the accepted links from the export file `developers.json`. `developers.<name>.donate` in `catalog.json` still works, and
shows as long as the developer set no donation link. Links are https only.

## Download counts

When someone taps **Get**, the store calls `GET /api/downloads/<app>/count`, and the service adds one to that
app's number for the day. Reviewers see the list at `/downloads`: the last 30 days and in total, per app
(each edition is an app of its own). It is meant as a rough signal of which apps people are interested in.

Delta Chat Desktop doesn't show the store's page but its own list, from the store's `xdcget-lock.json`. When counting
is on, the download addresses in that file are `GET /api/downloads/<app>/file` on the service, which counts and
redirects to the file in the store (`apps/<app>.xdc` next to `apps.json`, never an address from the request).
For this, `XDCSTORE_APPS` has to be a web address, not a file.

To turn it on, in this order:

1. Set `XDCSTORE_APPS` on the server, or `XDCSTORE_STORE_ORIGINS` (then it is `<first origin>/apps.json`).
   Only apps in that list are counted; with neither, none are.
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
- **Not counted:** apps shared in a chat.
- **Rough:** it counts taps, not installs. People who share one address count once per hour, and someone with many
  addresses can push a number up. To take out an app's numbers for a bad day, make a backup and then run this on the
  server, with the database from the `/data` volume:
  `sqlite3 xdcstore.sqlite "DELETE FROM downloads WHERE app_id = 'some-app' AND day = unixepoch('2027-01-31') / 86400"`
- **If the service is down**, Get works as always and the tap isn't counted. Delta Chat Desktop's list can't do that:
  choosing an app there fails until the service is back. The build asks the service first, and if it doesn't
  answer, the list gets the files' own addresses and the log a warning. So during a longer outage, run the deploy
  workflow: Desktop works again, uncounted, once it has loaded the new list (it keeps the old one for up to an
  hour). Run it once more when the service is back.

## Forges are adapters

All forge access goes through the `Forge` trait (`server/src/forge/mod.rs`): list submissions, read a pull
request and its review bundle, open/update/comment on/merge a pull request, commit to a branch, create,
merge and delete branches, read a file, verify webhooks.
It is an interface on purpose, so people can write an adapter for their forge or extend it. There are adapters
for GitHub, for Forgejo and, for development, `local`.

### Another forge

An adapter is one file that implements the trait, plus a branch in `forge_from_env` (`config.rs`). `forgejo.rs`
is the one to start from. What it has to get right, because approving relies on it:

- **The list of changed files** is complete, with both names of a renamed file, or says that something is missing.
- **`same_repo`** is only true for a branch that needed write access. Checks and server trust those more.
- **Commits and merges are tied to the reviewed commit**: if somebody pushed since, they fail.
- **Review bundles** only count when they come from the submission workflow as the default branch has it. Anything a
  pull request can change, such as its own workflow files, could upload a bundle with the right name.
- **`merge_branch`** leaves the fork's pull request merged or closed, not open.

The checks (`scripts/review/`) read the pull request too, through `scripts/review/forge.mjs`, and need a workflow
for that forge's CI.

## GitHub App

A GitHub App instead of a bot account: tokens last an hour and only reach the repositories the app is
installed on. Each store registers its own app and installs it on the repository with the app data, and no other.
[SELF-HOSTING.md](SELF-HOSTING.md#the-github-app) has the steps, with a prefilled form. GitHub's
[app manifest flow](https://docs.github.com/en/apps/sharing-github-apps/registering-a-github-app-from-a-manifest) works too, with the
same permissions and events.

Permissions are used for: reading pull requests and CI artifacts (the review bundles); contents write for
opening upload pull requests, committing the pinned file and screenshots to the pull request's branch,
`review/pr-<n>` branches for forks, and merging; commenting.

Everything reaches the default branch through pull requests, so it can be protected with a rule that requires them. For
`review/pr-<n>` the service opens one of its own and merges it at once, with a merge commit, which the repository has to
allow. Don't require approvals by people there, and give the app no exception from the rule.

## Forgejo

[SELF-HOSTING.md](SELF-HOSTING.md#data-on-forgejo) has the setup. How it differs from GitHub:

- **A bot account** instead of an app. Its token (`write:repository`, `write:issue`) doesn't expire and reaches every
  repository the bot can write to, so the bot is a collaborator of the data repository only. It could change workflows,
  which the GitHub App can't; the protected default branch prevents that.
- **Forks**: Forgejo merges only pull requests, so for `review/pr-<n>` the service opens one of its own, merges it at once
  and marks the developer's as "manually merged". If the repository doesn't allow that, it is closed instead. The
  approval comment says what happened.
- **Pull requests without a branch** (pushed to `refs/for/main`) count as a fork's, although Forgejo says that they come
  from the repository itself.
- **Commits**: the API can't be told which commit to build on. The service compares the parent afterwards, and doesn't merge
  if somebody pushed in between.
