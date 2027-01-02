# Submitted apps

One file per app: `catalog/<app id>.json`. New apps and changes arrive as pull requests, usually made with
the store's [submit page](../site/submit/). The format and its rules live in
[`site/submit/schema.js`](../site/submit/schema.js), shared by the submit page and the checks in CI.

```json
{
  "repo": "your-name/your-app",
  "subtitle": "Split bills with your group",
  "description": "What it does and who it's for.",
  "category": "finance",
  "tags": ["organisation"],
  "behaviour": ["collaborative"],
  "license": "MIT",
  "rights_confirmed": true
}
```

`license` (an SPDX id) and `"rights_confirmed": true` are required: you confirm that you may publish everything
in the app, including artwork, sounds, fonts and names, under that licence, and its licence file (`LICENSE`,
`LICENCE` or `COPYING`) is in the `.xdc` or at the top of the source repository. Details:
[Rights and licence](../docs/SUBMISSIONS.md#rights-and-licence). This store's own rules (for now: no apps for adults only, no political apps except free software and right-to-repair advocacy, no extremist content, and a short code of conduct):
[Rules of this store](../docs/SUBMISSIONS.md#rules-of-this-store).

`before_you_start` is optional: one or two short sentences (up to 160 characters) shown in a box above the
description, only for what goes wrong if people miss it, such as "Send this app to your Saved Messages first".
It counts against the [Polished badge](../docs/POLISHED.md), because polished apps normally work right away.

The `.xdc` comes from exactly one of:

- `repo`: releases on GitHub, or with `"forge": "codeberg.org"` on Codeberg (any Forgejo/Gitea host works),
  with one `.xdc` per release (`asset` picks one if there are several). **Recommended**: the release watcher
  turns each new release into an update pull request by itself;
- `xdc_url`: an https link to the `.xdc`, plus `source_code_url`; works for any host, but updates are sent by hand;
- `"upload": true`: the file itself, as `catalog/<app id>.xdc` next to the json. The submit page does this
  when the store's service has uploads on. Updates are uploaded by hand.

`author` (required on the submit page, from the developer profile) and the optional `author_url` and
`donate` describe the developer. The donation link shows on this app only.

The id can't be one of an app in [`catalog.json`](../catalog.json). A pull request may only touch the
files of the apps it submits; removing or renaming an app needs a normal code review.

When a reviewer approves, the merge pins the file to what was reviewed: `sha256` of the `.xdc`, and for
`repo` also `version` (the release tag). The store build ships only an `.xdc` with that hash, so a new
release shows up only after a pull request that changes `version`/`sha256` has been reviewed again.

What happens with a pull request: [docs/SUBMISSIONS.md](../docs/SUBMISSIONS.md).
The older hand-curated list stays in [`catalog.json`](../catalog.json); the build reads both.
