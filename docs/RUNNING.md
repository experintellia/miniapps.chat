# Running a store day to day

For whoever looks after a store that is set up already. Setting one up: [SELF-HOSTING.md](SELF-HOSTING.md). The examples use
`review.store.example` for the address of the service.

The team pages on the service are **Reviews** (`/moderate`), **Submissions** (`/review`) and **Downloads** (`/downloads`). Without the
service, apps are reviewed in normal pull requests, and the rest doesn't exist.

| When | Do this |
| --- | --- |
| There is a pull request for a new version | [Review the update](#updates-of-apps) |
| A review of an app is waiting, or was reported | [Moderate it](#reviews-of-apps) |
| An email reports a problem, or asks about personal data | [REPORTS.md](REPORTS.md), [PRIVACY.md](PRIVACY.md#requests-from-people) |
| A developer asks for another look at their app | [REVIEWING.md](REVIEWING.md#when-a-developer-asks-for-another-look) |
| An app has to go quickly | [REPORTS.md](REPORTS.md#when-a-report-arrives), step 2, then run the deploy workflow |
| You changed a repository variable | run *Actions → Deploy store to GitHub Pages* |

## Updates of apps

Once a day the data repository looks for new releases and opens a pull request for each, at most 5 a day.

1. Open it under **Submissions**. It shows what changed since the version in the store.
2. Try the app in the **Test** tab.
3. Press **Approve and merge**. Don't use GitHub's own merge button: the version then isn't pinned, and the store keeps the
   old one.

To skip a version, close the pull request. The next release gets a new one. After a merge, the store has the new version within about an
hour. More: [SUBMISSIONS.md](SUBMISSIONS.md#updates).

## Reviews of apps

Nothing people write is public before someone publishes it.

- **Waiting** has new and edited reviews. Publish, or choose a reason not to: spam or advertising, not about the app, abusive or hateful,
  personal data, other. Criticism isn't a reason. The author sees the reason and your note, so write the note for them.
- **Reported** has published reviews that a reader reported. Keep it or take it down.
- **Votes** shows the newest star ratings and what is known about the accounts, to notice fake ones.

Look at the chosen name too, because it is published with the review. The page warns about names that look official.

## People on the team

- **Moderators** decide about written reviews. **Reviewers** can do that and decide about apps.
- To add someone, let them sign in at `https://review.store.example/login`. The page then shows the value that goes into
  `XDCSTORE_REVIEWERS` or `XDCSTORE_MODERATORS`; restart the service afterwards. A reviewer can also give a role on
  **Reviews → People**, without a restart.
- To remove someone, take them off that list and restart, and check under **People** that the role is gone. Who can sign in as staff:
  [SERVER.md](SERVER.md#login-and-roles).

## Deploys

| What | How it gets live |
| --- | --- |
| Store (`site/`, `scripts/`) | by itself, after each merge to `main` |
| App data | by itself, within about an hour after a merge in the data repository |
| Scripts that run in the data repository | by hand: put the new commit into its `.github/code-commit`, in a pull request |
| Service (`server/`) | by itself after a merge, once `DEPLOY_HOST` is set and the tests pass ([how](SERVER.md#container-image)) |
| Login bot (`loginbot/`) | by hand: run *Login bot image*, then start the new image on the server ([how](../loginbot/README.md#update-the-bot)) |

## When something is down

- **The service:** the store, Get and the last ratings keep working. Signing in and rating don't. If downloads are
  counted, Delta Chat Desktop can't load apps; see [Download counts](SERVER.md#download-counts) for what to do in a longer outage.
- **The login bot:** people can't sign in with Delta Chat. Those who are signed in stay signed in.
- **A deploy of the store failed:** the published store stays as it was. The log of the workflow names the reason.
