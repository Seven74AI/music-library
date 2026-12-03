# Issue tracker: GitHub

Issues and PRDs for this repo live as GitHub issues on `Seven74AI/music-library` (the fork, `origin`). `mnlamart/music-library` is upstream only — never file issues or PRs there. Use the `gh` CLI for all operations, always with `--repo Seven74AI/music-library`.

## Conventions

- **Create an issue**: `gh issue create --repo Seven74AI/music-library --title "..." --body "..."`. Use a heredoc for multi-line bodies.
- **Read an issue**: `gh issue view <number> --repo Seven74AI/music-library --comments`, filtering comments by `jq` and also fetching labels.
- **List issues**: `gh issue list --repo Seven74AI/music-library --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with appropriate `--label` and `--state` filters.
- **Comment on an issue**: `gh issue comment <number> --repo Seven74AI/music-library --body "..."`
- **Apply / remove labels**: `gh issue edit <number> --repo Seven74AI/music-library --add-label "..."` / `--remove-label "..."`
- **Close**: `gh issue close <number> --repo Seven74AI/music-library --comment "..."`

The clone has two remotes (`origin`, `upstream`) and no `gh` default, so `gh` cannot infer the repo from `git remote -v`; pass `--repo` explicitly.

## When a skill says "publish to the issue tracker"

Create a GitHub issue.

## When a skill says "fetch the relevant ticket"

Run `gh issue view <number> --repo Seven74AI/music-library --comments`.
