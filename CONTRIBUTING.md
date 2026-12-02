# Contributing to Music Library

## For AI Workers

This project uses automated kanban workers (Hermes: coder, reviewer, researcher, planner). Also read `AGENTS.md` for policy, Node setup, and the dev server.

Issues and PRs target `Seven74AI/music-library` (the fork, `origin`). `mnlamart/music-library` is upstream only: never open a PR or issue there.

### Quick Start

```bash
npm install
cp .env.example .env
npm run migrate:deploy && npx prisma generate --sql
```

### Running Tests

```bash
# Gate: lint + all tests (test:all does not lint)
npm run lint && npm run test:all

# Individual suites
npm run typecheck     # TypeScript
npm test -- --run     # Vitest unit tests
npm run test:e2e:run  # Playwright E2E
npm run lint          # oxlint
```

### PR Workflow

1. Branch from `main`: `git checkout -b feat/t_XXXXX`
2. Implement + tests
3. Run `npm run lint && npm run test:all` — both must pass
4. Push to `origin` (`Seven74AI/music-library`), open the PR against `Seven74AI/music-library` (`gh pr create --repo Seven74AI/music-library`)
5. CI must pass (`lint`, `typecheck`, `vitest`, `playwright`)

### Environment

- `MOCKS=true` enables mocked external services
- Node.js 24 (`package.json` engines)
- npm is canonical (lockfile: `package-lock.json`); `pnpm-lock.yaml` and `pnpm-workspace.yaml` are kept in sync — do not delete
