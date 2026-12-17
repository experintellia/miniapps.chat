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
  "behaviour": ["collaborative"]
}
```

The `.xdc` comes from exactly one of:

- `repo`: a GitHub release with one `.xdc` (`asset` picks one if there are several);
- `xdc_url`: an https link to the `.xdc`, plus `source_code_url`; works for any host;
- `"upload": true`: the file itself, as `catalog/<app id>.xdc` next to the json. The submit page does this
  when the store's service has uploads on.

When a reviewer approves, the merge pins the file to what was reviewed: `sha256` of the `.xdc`, and for
`repo` also `version` (the release tag). The store build ships only an `.xdc` with that hash, so a new
release shows up only after a pull request that changes `version`/`sha256` has been reviewed again.

What happens with a pull request: [docs/SUBMISSIONS.md](../docs/SUBMISSIONS.md).
The older hand-curated list stays in [`catalog.json`](../catalog.json); the build reads both.
