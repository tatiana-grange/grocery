GIT WORKFLOW REMINDER (project: grocery)

You are about to run a git/gh command that writes history. Follow the project's git
workflow before you continue. Full detail: `.agents/skills/git-workflow/SKILL.md` and
`CONTRIBUTING.md` (read `CONTRIBUTING.md` now if you have not this session).

Key rules:

- Branch first. Never commit straight to `staging` or `main`. Branch off `staging` by
  default. Exception: work that builds on an unmerged feature branch is branched off that
  branch (a stacked branch) — see the git-workflow skill.
- No pull requests since 2026-11-30. On the user's word, a feature branch lands on `staging`
  as one squash commit made from the CLI (`git merge --squash`, curated message), then pushed.
  Run the gates locally first: no CI runs before the push. See `CONTRIBUTING.md`, "No pull
  requests". `main` still moves only by promotion (fast-forward to `staging`), and through the
  machine-generated release-please Release PR.
- Commit messages: Conventional Commits plus a gitmoji, `type(scope): <gitmoji> subject`
  (`feat(api): ✨ add a quantity step`). The type, the scope, and the emoji for that type
  must be valid values from `commitlint.config.ts`; the scope is required. The emoji goes
  after the colon, never before the type. Write a body that says
  why (approach, what was rejected, the constraint) whenever the commit makes a decision.
- Do NOT co-author commits with Claude. No `Co-Authored-By:` line, no attribution trailer.
  The project constitution forbids it.
- Never run `pnpm fmt` across the whole repo (it rewrites dozens of unrelated files).
  Format only the files you changed.
- Commit the task's `project-management/` files (its spec and work document). They are
  tracked on this project and ride along in the squash commit. `specs/` is an archive of the
  first four lots: do not add to it.
- Never commit `.env` files or secrets of any kind.
- Never write `BREAKING-CHANGE:` in a commit or PR unless a major release is intended.
- **Commit on your own; never share on your own.** Committing on a feature branch needs no
  go-ahead: commit each coherent step, with a valid message. `git push` and any merge
  need the user to ask for them explicitly. Green checks are not consent.
