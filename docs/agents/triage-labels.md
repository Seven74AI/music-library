# Triage labels

The triage skill speaks in role names. This file maps those roles to the label strings on `Seven74AI/music-library`.

| Role              | Label             | Meaning                                                                   |
| ----------------- | ----------------- | ------------------------------------------------------------------------- |
| `needs-triage`    | `needs-triage`    | Maintainer needs to evaluate this issue                                   |
| `needs-info`      | `needs-info`      | Waiting on the reporter                                                   |
| `ready-for-agent` | `ready-for-agent` | Fully specified. The harness builds it. Add this only when the user asks. |
| `ready-for-human` | `hitl`            | A person does part of the work. The harness skips the story.              |
| `wontfix`         | `wontfix`         | Will not be actioned                                                      |

`needs-human` is the label the harness applies when a build stops. Re-add `ready-for-agent` to retry that story.

The harness sets `backlog`, `in-progress`, `review`, and `agent-building`. Agents do not add or remove those.

How to file epics and stories is the Hermes skill `agent-harness-tickets`. The builder guard that stays in this clone is [`_bmad/custom/rules.toml`](../../_bmad/custom/rules.toml).
