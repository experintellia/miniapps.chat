# Delta Chat login bot

People sign in to the store with Delta Chat through
[deltachat-loginbot](https://github.com/deltachat-bot/deltachat-loginbot), a small web service with a Delta
Chat account. It shows a QR code, sees who scans it, and tells the store's service the fingerprint of that
person's key. One bot serves one site, so every store needs its own.

This folder builds a container image of it:

- `Dockerfile` takes a fixed upstream version (`LOGINBOT_COMMIT`) and applies `patches/`.
- `patches/` has these changes:
  1. Upstream, somebody who scans the code but closes the page before it goes on is signed in without a scan
     on the next try in that browser, for up to 15 minutes. Now a scan only counts for the page it was made
     on.
  2. Upstream always returns an empty name. Now it returns the name people gave their profile.
  3. After the scan, the bot sends a 6-digit code into the chat, which has to be typed on the sign-in page.
     The bot then adds `confirmed: true` to what it tells the store.
  4. The bot forgets people some days after their last sign-in.
  5. The message with the code names the address of the sign-in page, and only 1000 sign-ins can be open at
     once.
  6. Loading the sign-in page again shows the same QR code, as long as nobody used it. Sessions that ran out are
     dropped from memory, and groups nobody joined are deleted after an hour.
  7. The message says that the code can also go into the store inside Delta Chat, where the service passes it on to
     the bot (see "a typed code" in `docs/SERVER.md`).
  8. The code comes in a second message of its own, which quotes the explanation, so that copying the message copies
     just the code.
- `static/` is our sign-in page.
- `entrypoint.sh` writes the bot's config file from environment variables.

The bot is licensed under MPL-2.0 or later, and so are the changes in `patches/`.

## Settings

| variable | default | meaning |
|---|---|---|
| `LOGINBOT_EMAIL`, `LOGINBOT_PASSWORD` | | the bot's own mail account, see below |
| `LOGINBOT_PUBLIC_URL` | | the address of the bot itself, e.g. `https://login.example.org`. The bot tells people to type their code only there |
| `LOGINBOT_REDIRECT_URI` | | `<XDCSTORE_PUBLIC_URL>/auth/deltachat/callback` |
| `LOGINBOT_CLIENT_SECRET` | | a long random value, the same as `XDCSTORE_DELTACHAT_CLIENT_SECRET` |
| `LOGINBOT_CLIENT_ID` | `store` | the same as `XDCSTORE_DELTACHAT_CLIENT_ID` |
| `LOGINBOT_SITE_NAME` | host of the redirect address | what the bot calls the store in the chat, e.g. `store.example.org` |
| `LOGINBOT_FORGET_AFTER_DAYS` | `30` | days after the last contact until the bot deletes somebody's chats, name, address and key. They can still sign in to the same store account later |
| `LOGINBOT_LOG_LEVEL` | `warn` | `info` logs the key fingerprint of everyone who signs in |

It listens on port 8080 and needs its own hostname with TLS, which goes into `XDCSTORE_DELTACHAT_URL`.

**Mail account:** use an address on a [chatmail relay](https://chatmail.at/relays). There is no sign-up: the
relay creates the account when the bot first connects, as long as the name has the right length (by default
exactly 9 letters or digits) and the password has at least 9 characters. Relays delete accounts that
aren't used for a while (by default 90 days), so keep the bot running.

**Data:** `/data`, writable for user 1000, holds the bot's key and messages. Without a backup nobody loses
their store account, because that depends on their own key. Changing the mail account later needs an empty
`/data`.

## Dokku

Two versions can't use `/data` at the same time, so turn zero-downtime deploys off once:
`dokku checks:disable NAME`. Sign-in is then away for a few seconds during a deploy.

The workflow **Login bot image** builds the image for amd64 and arm64. It only runs when started by hand, and
it doesn't deploy, unlike the one of the service. Make the package public after the first run.

## Update the bot

After a change in this folder, run **Login bot image** and start the image with the new tag on your server. `/healthz` answers
once the bot has signed in to its mail account.

For a newer upstream version, change `LOGINBOT_COMMIT` and run `docker build loginbot`. If a patch no longer applies, the build stops: check
whether upstream has fixed the same thing, then drop or redo the patch. The patches also extend upstream's
login test, which needs a chatmail relay: `cargo test --test login_flow -- --ignored`, with
`CHATMAIL_DOMAIN` set to use another relay than theirs.
