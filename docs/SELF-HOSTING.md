# Run your own store

This store is made to be copied: fork it, choose your own apps, and publish it under your own name. The store is a
static site, so **GitHub is all you need for a store that works**. The server is only for reviewing submissions in the
browser and for accounts, ratings and the developer pages, and you can add it later or never.

| Part | What it is | Needed? |
| --- | --- | --- |
| Code repository | your fork of this repository; builds and publishes the site | yes |
| [Data repository](#2-your-app-data) | your app list, store pages, pinned versions, screenshots | yes |
| [Submissions](#6-submissions-optional) | pull requests for apps, with automatic checks | no |
| [Server](#7-the-server-optional) | review in the browser, sign-in, ratings, developer pages to submit and claim apps | no |

The examples use `you` for your GitHub name, `my-store` and `my-store-data` for the repositories, and `store.example` and
`review.store.example` for the addresses.

## 1. Get the code

1. Fork this repository.
2. In your fork, open *Actions* and turn the workflows on. GitHub switches them off in new forks, and the scheduled
   "Catalog check" may need to be turned on separately.

## 2. Your app data

Make a second, public repository, for example `you/my-store-data`. Either start small, with these three files:

- `store.json`: `{ "format": 1 }`. Apps can come from GitHub and Codeberg; to add other Forgejo servers, see
  [Forgejo servers](SUBMISSIONS.md#forgejo-servers)
- `pins.json`: `{}`
- `catalog.json`, with at least one app:

  ```json
  { "apps": [ { "xdcget": "davidsm10-poll", "category": "tool", "subtitle": "Ask the group" } ] }
  ```

  `xdcget` is an id from the [official collection](https://webxdc.org/apps/); `"repo": "owner/name"` takes an app from
  its GitHub releases. All fields are explained in
  [our data repository](https://github.com/experintellia/miniapps.chat-data/blob/main/catalog/README.md#fields-of-catalogjson).

Or fork [miniapps.chat-data](https://github.com/experintellia/miniapps.chat-data) and remove what you don't want. Our texts,
review results and badges are then yours to keep up to date, and so is the responsibility for what you list.

Then pin the apps. A pin records the exact version, checksum and licence; the store ships nothing else.

```sh
git clone https://github.com/you/my-store && cd my-store
git clone https://github.com/you/my-store-data data
python3 scripts/pin_apps.py      # needs Python 3.11 or newer
python3 scripts/check_data.py
cd data && git add -A && git commit -m "My apps" && git push
```

You pass these apps on to others, so check that each one has a licence that allows it, and that you may use its name,
icon and screenshots.

## 3. Make it yours

In your code repository, under *Settings → Secrets and variables → Actions → Variables*:

| Variable | What |
| --- | --- |
| `DATA_REPO` | `you/my-store-data`. **Required**, nothing is built without it. |
| `STORE_NAME` | the name of your store; without it, "xdc store" |
| `STORE_IMPRINT_URL`, `STORE_OPERATOR_NAME`, ... | who runs the store and how to report a problem, see the [README](../README.md#imprint-impressum). Some countries require an imprint. |

And in the files of your fork:

- **Rules**: [SUBMISSIONS.md, "Rules of this store"](SUBMISSIONS.md#rules-of-this-store) has the rules of miniapps.chat. Replace
  them with yours.
- **Terms, privacy policy and report page** are in `site/index.html`. They describe how miniapps.chat works. Read them
  and change what isn't true for you; they are not legal advice. [REPORTS.md](REPORTS.md) says how to handle reports.
  [PRIVACY.md](PRIVACY.md) lists what to do before you open submissions or sign-in.
- **About page, source code and issue links**, also in `site/index.html`, lead to the original project.
  The code is under the [AGPL](../LICENSE): if you change it, the people who use your store must be able to get your version.
  So point the source code link at your fork and keep the fork public. That covers changes to the server too.
- **Icons** in `site/icons/` and the colours in `site/style.css`.

Keep a list of what you changed: it is what you have to look at when you [update](#8-updates).

## 4. Publish

1. *Settings → Pages → Build and deployment → Source*: **GitHub Actions**.
2. *Actions → Deploy store to GitHub Pages → Run workflow*.

Your store is then at `https://you.github.io/my-store/`. For your own domain, set it under *Pages → Custom domain* and run the
workflow again, because the list for Delta Chat Desktop contains full addresses. In Delta Chat, people set the
address under *Settings → Advanced → App Picker URL*.

After a change in the data repository, "Catalog check" deploys the store within about an hour. To see it
sooner, run the deploy workflow by hand. What else there is to do once the store runs: [RUNNING.md](RUNNING.md).

The result is a folder of plain files. To publish it somewhere other than GitHub Pages, build it with the commands in
the [README](../README.md#run-locally) and copy `site/` to any web server. Set `STORE_BASE_URL` to its address when you build.

## 5. Keep the apps up to date

```sh
python3 scripts/pin_apps.py --check       # which apps have a newer release?
python3 scripts/pin_apps.py davidsm10-poll   # move this one
```

Try the new version, then commit `data/`. With the workflows of [step 6](#6-submissions-optional), the data repository looks for new
releases by itself once a day and opens a pull request for each. Approve these on the server's review page;
[without a server](RUNNING.md#without-the-service), pin the version by hand. To remove an app, delete it from `catalog.json`, `pins.json`, `reviews.json` and the
folders named after it, and run `check_data.py`.

## 6. Submissions (optional)

Developers then send their apps as pull requests to your data repository, and checks run on each one.
How it works: [SUBMISSIONS.md](SUBMISSIONS.md).

1. Copy `.github/` from [miniapps.chat-data](https://github.com/experintellia/miniapps.chat-data/tree/main/.github) into your data
   repository. `.github/code-commit` names the commit whose scripts run there. To run your fork's scripts, change
   `repository: experintellia/miniapps.chat` in the workflows to your code repository and put one of its commits in
   `code-commit`. In `CODEOWNERS` and the issue form, put in your own names.
2. *Settings → Actions → General*: allow GitHub Actions to create and approve pull requests. The workflows that look for
   new releases and import apps need it.
3. Protect `main` with a rule that requires your approval for changes to `.github/`, since those workflows can use your AI
   access.
4. For the AI report, set up the [AI sign-in](SUBMISSIONS.md#ai-sign-in) in the **data** repository. Without it the
   checks run and the AI part is skipped.
5. Before you start the xdcget import, put the apps you don't want into the variable `XDCGET_SKIP`.
6. Make sure that `.github/code-commit` names a commit that is at least as new as the code your server runs. Older checks don't
   know changes by an app's developer and report them as errors.
7. In the code repository, set the variable `SUBMISSIONS_OPEN` to `true`, link the submit page in `site/index.html` (the entry
   that says "Soon") and deploy.

## 7. The server (optional)

It needs a host that runs containers (512 MB of memory is enough), a domain name for it, and a proxy in front that does
TLS, such as Caddy. All settings are in [SERVER.md](SERVER.md).

### The GitHub App

The server works on your data repository as a GitHub App: it reads the pull requests, adds the approved files and merges.

1. Open this address with your own values in it. It fills in the form. For an organization, use
   `https://github.com/organizations/<org>/settings/apps/new?...` instead.

   ```
   https://github.com/settings/apps/new?name=my-store&url=https://store.example&webhook_url=https://review.store.example/webhook&webhook_active=true&public=false&contents=write&pull_requests=write&actions=read&events[]=pull_request&events[]=workflow_run
   ```

2. Check the form before you press *Create GitHub App*:
   - webhook URL: the address of your server, ending in `/webhook`
   - repository permissions: *Contents* and *Pull requests* read and write, *Actions* read-only
   - **no** *Workflows* permission. Without it, the app can't change the workflows.
   - events: *Pull request* and *Workflow run*
   - only on this account
3. Make a webhook secret with `openssl rand -hex 32` and put it into *Webhook secret*.
4. After creating it, note the **App ID** and press *Generate a private key*, which downloads a `.pem` file.
5. *Install App*: choose *Only select repositories* and pick **only the data repository**.
6. Give the server these settings:

   | Setting | Value |
   | --- | --- |
   | `GITHUB_REPO` | `you/my-store-data` |
   | `GITHUB_APP_ID` | the App ID |
   | `GITHUB_APP_PRIVATE_KEY` | the content of the `.pem` file, as one line with `\n` for the line breaks |
   | `GITHUB_WEBHOOK_SECRET` | the secret from step 3 |

   To get the key as one line: `awk 'NF {printf "%s\\n", $0}' my-store.private-key.pem`. Keep key and secret on the
   server only, never in a repository, and delete the downloaded file.

### Start it

Build the image by starting the **Service image** workflow by hand, or yourself with `docker build -f server/Dockerfile -t my-store-server .`
Then, with the settings in a file `server.env` that only you can read:

```sh
XDCSTORE_PUBLIC_URL=https://review.store.example
XDCSTORE_TRUST_PROXY=1
# who signs in as reviewer, separated by commas: a Delta Chat profile by its key fingerprint (with the
# login bot from loginbot/), or a Fediverse account on a Mastodon-type server (Mastodon, Pleroma,
# Akkoma, GoToSocial, Pixelfed)
XDCSTORE_REVIEWERS=dc:0123456789ABCDEF0123456789ABCDEF01234567,fedi:@you@fediverse.example
# and the four GITHUB_ settings from above
```

```sh
docker volume create my-store-data
docker run -d --name my-store --restart unless-stopped --env-file server.env \
  -v my-store-data:/data -p 127.0.0.1:8080:8080 my-store-server
```

For **signing in with Delta Chat**, also run the bot from [`loginbot/`](../loginbot/README.md) at an address of its own, and add
`XDCSTORE_DELTACHAT_URL`, `XDCSTORE_DELTACHAT_CLIENT_ID` and `XDCSTORE_DELTACHAT_CLIENT_SECRET`. Signing in with the
Fediverse needs no setup.

Let the proxy send `review.store.example` to `127.0.0.1:8080`. `https://review.store.example/healthz` answers when it runs, and you
sign in there with an account from `XDCSTORE_REVIEWERS`; nobody has a password. Delta Chat shows your key
fingerprint in any chat's encryption info. Delta Chat opens the reviewer tools only with a login bot that
confirms the sign-in in the browser, like the one in `loginbot/`; Misskey-type accounts never do (see
[SERVER.md](SERVER.md#login-and-roles)). In the app's settings on GitHub, *Advanced → Recent Deliveries* shows whether
the webhooks arrive.

To let developers send apps from the server's `/developer` page, without a GitHub account, set `XDCSTORE_SUBMIT=1`.
Set it together with the variable `SUBMISSIONS_OPEN` of [step 6](#6-submissions-optional), so that the store, its privacy policy and the
server say the same. `GITHUB_REPO` has to be the **data** repository, because that is where the pull requests go.
For the store to link there, set `XDCSTORE_STORE_ORIGINS=https://store.example` and put the server's address into the repository variable `STORE_SERVICE_URL` (with `STORE_SERVICE_HOST`): the deploy writes it
into the `xdcstore-service` meta tags of `site/index.html` and `site/submit/index.html`. The same variable turns on
sign-in, ratings and reviews in the store, for everyone. While `xdcstore-beta` is `on` (the default), only browsers that
opened the store with `?beta=1` show the way to submit an app. Read [PRIVACY.md](PRIVACY.md) first.

## 8. Updates

- **Code**: merge the new version into your fork, look at the files you changed in step 3, and let the deploy run.
- **Checks in the data repository**: put the new commit into `.github/code-commit`, in a pull request.
- **Server**: build a new image, then stop the old container and start the new one with the same volume. Make a backup first.
  Or let the **Service image** workflow deploy by itself after each merge that changes the server: see
  [SERVER.md](SERVER.md#container-image).

If the code says it reads another `format` than your `store.json` has, the data layout has changed. The build stops and your
published store stays as it was.

## 9. Backups

- **The repositories** hold everything the store shows. A clone of each is a backup.
- **The server** keeps its database and cached review results in `/data`. Stop it, copy the volume, start it again:

  ```sh
  docker stop my-store
  docker run --rm -v my-store-data:/data:ro -v "$PWD":/backup debian:bookworm-slim tar czf /backup/my-store-data.tar.gz -C /data .
  docker start my-store
  ```

- **Settings**: keep a copy of `server.env` in a password manager. A lost private key is no problem: make a new one in
  the app's settings and delete the old one.
