# Issue tracker: GitHub

Issues and PRDs for this repo live as GitHub issues on `Seven74AI/music-library` (the fork, `origin`). `mnlamart/music-library` is upstream only — never file issues or PRs there.

The clone has two remotes and no `gh` default, so pass `--repo Seven74AI/music-library` on every `gh` call.

How to shape epics and stories, chain them, and label them is the Hermes skill `agent-harness-tickets`. The repo address that skill reads is in [`_bmad/custom/ticketing-store-config.toml`](../../_bmad/custom/ticketing-store-config.toml).

Do not commit an audit write-up under `docs/design/audits/`. The epic and its stories are the record. Screenshots in that folder may stay. When an epic's last story merges, the harness deletes any `docs/design/audits/*.md` path the epic body names, and it runs the retrospective. The verdict is a comment on the epic. The harness then adds `needs-human`. Closing the epic stays a person's step.

## When a skill says "publish to the issue tracker"

Follow `agent-harness-tickets`. One story or bug is one issue. Several related stories are an epic (label `epic`) with stories as sub-issues.

## When a skill says "fetch the relevant ticket"

Run `gh issue view <number> --repo Seven74AI/music-library --comments`.
