# Running a store day to day

For whoever looks after a store that is set up already. Setting one up: [SELF-HOSTING.md](SELF-HOSTING.md). The examples use
`review.store.example` for the address of the service.

The team pages on the service are **Reviews** (`/moderate`) and, for reviewers only, **Submissions** (`/review`), **Claims** (`/claims`) and
**Downloads** (`/downloads`). Without the service, only [updates](#without-the-service), reports and deploys are left to do.

| When | Do this |
| --- | --- |
| There is a pull request for a new version | [Review the update](#updates-of-apps) |
| A review of an app is waiting, or was reported | [Moderate it](#reviews-of-apps) |
| A developer asks to manage an app | Decide under **Claims** ([how it works](SERVER.md#claiming-an-app)) |
| An email reports a problem, or asks about personal data | [REPORTS.md](REPORTS.md), [PRIVACY.md](PRIVACY.md#requests-from-people) |
| A developer asks for another look at their app | [REVIEWING.md](REVIEWING.md#when-a-developer-asks-for-another-look) |
| An app has to go quickly | [REPORTS.md](REPORTS.md#when-a-report-arrives), step 2, then run the deploy workflow |
| You changed a `STORE_…` variable, `DATA_REPO` or `SUBMISSIONS_OPEN` | run *Actions → Deploy store to GitHub Pages* |

## Updates of apps

Once a day, a data repository on GitHub looks for new releases and opens a pull request for each, at most 5 a day.

1. Open it under **Submissions**. It shows what changed since the version in the store.
2. Try the app in the **Test** tab.
3. Press **Approve and merge**. Don't use GitHub's own merge button, because only the review page pins the new file. Without
   that, an app with its own file in `catalog/` disappears from the store, and one in `catalog.json` stays at an old file.

To skip a version, close the pull request. The next release gets a new one. After a merge, the store has the new version within about an
hour. More: [SUBMISSIONS.md](SUBMISSIONS.md#updates).

**Merged with GitHub's button by mistake?** Revert the merge. That version isn't offered again, so move the app by hand: with
`python3 scripts/pin_apps.py <id>` if it is in `catalog.json`, otherwise with a pull request that has the new `version`, approved on the review page.

### Without the service

Nothing pins a merged pull request then. For an app in `catalog.json`, run `python3 scripts/pin_apps.py <id>`, commit that, and close the
update pull request. For an app in `catalog/`, put the `version` and the `sha256` of the checked file into `catalog/<id>.json` before you merge.

## Reviews of apps

Nothing people write is public before someone publishes it.

- **Waiting** has new and edited reviews. Publish, or choose a reason not to: spam or advertising, not about the app, abusive or hateful,
  personal data, other. Criticism isn't a reason. The author sees the reason and your note, so write the note for them.
  Several reviews by one person are in one row, with **Reject all** and an undo for spam. Marks such as links or repeated text are only hints.
- **Reported** has published reviews that a reader reported. Keep it or take it down.
- **Votes** shows the newest star ratings and what is known about the accounts, to notice fake ones.

Look at the chosen name too, because it is published with the review. The page warns about names that look official.

## People on the team

- **Moderators** decide about written reviews. **Reviewers** can do that and decide about apps.
- To add someone, let them open `https://review.store.example/account` and sign in. The page shows the value that goes into
  `XDCSTORE_REVIEWERS` or `XDCSTORE_MODERATORS`. Restart the service; they have the role once they sign in again. A reviewer can also give a role on
  **Reviews → People**, without a restart.
- To remove someone, take them off that list and restart, and check under **People** that the role is gone. If it was
  given there, set it to *No role* there too. Who can sign in as staff:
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

- **The service:** browsing and Get keep working. Signing in, rating and the team pages don't, and ratings and reviews don't show, unless
  [the exported files](SERVER.md#ratings-and-the-static-export) are also somewhere else. If downloads are
  counted, Delta Chat Desktop can't load apps; see [Download counts](SERVER.md#download-counts) for what to do in a longer outage.
- **The login bot:** people can't sign in with Delta Chat. Those who are signed in stay signed in.
- **A deploy of the store failed:** the published store stays as it was. The log of the workflow names the reason.
