# Branch and pull request workflow (M0-05, KAN-89)

## Names

- **Branch:** the ticket key first, for example `KAN-21-login`, `feature/KAN-21-login`, or `stack/KAN-21-login` for a
  stacked PR. Jira then links the branch and the PR to the ticket by itself.
- **Commit:** starts with the ticket key: `KAN-21: add login lockout`.

## Pull requests

- One feature per PR. When features depend on each other, **stack** them: each PR's base is the previous PR's
  branch, and they are merged bottom first. Each PR gets its own CI run, so safety and quality checks run per
  feature.
- The description follows `.github/pull_request_template.md`: the Jira ticket, what changed, how it was tested
  (TC-* IDs), a 360 px screenshot for UI changes, and the checklist.
- **Migrations:** a PR with a new Prisma migration says so in its title. Each migration lives in the PR of the
  feature that needs it. After merge, the owner applies it to the shared database (`npx prisma migrate deploy`)
  and tells the team to pull.

## Jira

To Do, then In Progress (branch created), then **ready** (PR open and CI green), then Done (merged and deployed).
Each ticket has a web link to its PR.

## Protecting `main` (GitHub > Settings > Branches > Add rule for `main`)

| Setting | Value | Why |
| --- | --- | --- |
| Require a pull request before merging | on | nothing reaches `main` without a PR |
| Required approvals | 1 (when there is a second reviewer) | Section 4.4: a second person reviews every change |
| Require status checks to pass | `Server - lint and tests`, `Client - lint, tests and build`, `Security - dependencies and secrets`, `Browsers - Playwright smoke suite`, `CodeQL` | CI must be green |
| Require branches to be up to date | on | the checks ran on what will be merged |
| Allow force pushes / deletions | off | history on `main` is never rewritten |

While one person builds every ticket, "Required approvals" stays at 0 (GitHub does not let you approve your own
PR); CodeRabbit's review and the green checks stand in for the second reviewer.
