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

A single story or bug: create one GitHub issue. Several related stories: publish them as an epic, following the agent harness contract below. BMad's ticket store is already set to GitHub in [`_bmad/custom/ticketing-store-config.toml`](../../_bmad/custom/ticketing-store-config.toml) (it needs `gh` 2.94 or later for sub-issues and "blocked by").

## When a skill says "fetch the relevant ticket"

Run `gh issue view <number> --repo Seven74AI/music-library --comments`.

## Agent harness contract

The [agent harness](https://github.com/Seven74AI/agent-harness) builds issues labelled `ready-for-agent` unattended, with `bmad = true` for this repo (see its README, "BMad epics and stories"). Every agent that creates, edits or labels issues here follows these rules.

- **Epic and stories.** An epic is an issue labelled `epic`; each story is a sub-issue of it, in build order. The harness never builds the epic itself.
- **Order.** Stories with no open "blocked by" relation run in parallel, up to the harness's concurrency limit. Set a "blocked by" relation (BMad `after`) on every story that needs another one first. Stories that edit the same files are always chained, never left to run in parallel.
- **Who starts a build.** A person decides when a build starts, on the epic once they have reviewed its stories. They add `ready-for-agent` themselves, or explicitly ask an agent to add it in the conversation. Agents never add it on their own initiative, and never on an epic's stories unless asked for that story by name. On a single story outside an epic, the label builds that story only.
- **Status labels belong to the harness.** `in-progress` and `review` are set and removed by the harness; agents never touch them. `backlog` is the resting status for an unstarted ticket.
- **Human work.** `hitl` (a person does part of the work) or `needs-human` parks a story; the harness skips it and tells the epic. Use them only when a person really has to act.
- **Self-contained stories.** A build agent sees the issue, its epic and the repo, nothing else. `_bmad-output/` is gitignored, so a story must carry its own fix and verification in full, or point only to committed files.
- **Closing.** The harness comments on the epic when every story has merged; a person closes the epic after the closure check (BMad `bmad-retrospective`).
