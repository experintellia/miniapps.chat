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

Instead of `repo` (newest GitHub release with one `.xdc`; `asset` picks one if there are several),
`xdc_url` with an https link to the `.xdc` plus `source_code_url` works for any host.

What happens with a pull request: [docs/SUBMISSIONS.md](../docs/SUBMISSIONS.md).
The older hand-curated list stays in [`catalog.json`](../catalog.json); the build reads both.
