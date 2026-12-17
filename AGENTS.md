# Agent instructions (grocery)

This file is the one source of instructions for every agent. `CLAUDE.md` only imports it, so
Claude Code, Cursor and Codex all read the same rules. What follows, up to the chisel block,
is this project's own. The chisel block routes the task workflow. Put new project rules here,
outside the chisel markers.

# Intro

You are a senior TypeScript programmer with experience in the NestJS framework, React framework, TailwindCSS, Radix UI and MikroORM and a preference for clean programming and design patterns.

Generate code, corrections, and refactorings that comply with the basic principles and nomenclature.

# Writing rules

Always report out in plain English. Short sentences, everyday words, one idea per sentence. Never invent codenames or shorthand, no arrow chains, no stacked jargon. Lead with the answer in a sentence or two, then detail below. On long tasks, translate your final summary into plain language — don't paste your dense working notes. When in doubt, dumb it down; I'd rather ask a follow-up than decode density.

# Rules

Before saying or doing anything, read the reading list in §C · Reading list of
`.agents/project.md`. It names the README, `apps/documentation/INDEX.md`, the guidelines (the
general ones always, the frontend or backend ones when you work on that code), the
constitution and `CONTRIBUTING.md`. You must always follow those guidelines.

Before committing or opening a PR, read `CONTRIBUTING.md` and follow it.
Never write the token `BREAKING-CHANGE:` in a commit message unless you intend to force a major release.

## Git

Commit on your own, share only when asked.

- **Commit without asking.** On a feature branch, commit every coherent step as you go. You
  do not need my go-ahead for that.
- **Never push or merge unless I ask for it.** Finishing the work is not a request, and green
  CI is not consent.
- **No pull requests** (decided 2026-11-30). A feature branch lands on `staging` as one squash
  commit made from the CLI, then pushed, when I ask for the merge. Run the gates locally first:
  no CI runs before the push. Details in `CONTRIBUTING.md`, "No pull requests".
- **Never add a `Co-Authored-By:` line, and never credit Claude in a commit message.** If
  the tool adds one by default, strip it before committing.
- Branch off `staging` by default. Branch off the parent feature branch when the work
  builds on an unmerged one, and base its pull request on that parent branch.

Full detail: `CONTRIBUTING.md` and `.agents/skills/git-workflow/SKILL.md`.

## Working with chisel in this repo

These rules came out of the first task run with chisel (lot 5, slice 01). They sit here, outside
the chisel block, because `chisel update` rewrites the block and the files chisel installs.

- **Generated migrations.** After `pnpm --filter=api db:migrate:create`, read the SQL before
  anything else. MikroORM adds a `drop index` and a `create index` line for each of the eight
  `*_search_idx` search indexes, because a migration creates them by hand and no entity declares
  them. Declaring them on the entities would break `db:fresh:seed` and the test schema, since
  `normalize_search` does not exist yet when the schema is built. Remove every line that is not
  part of your change, and write in the worklog what you removed. The Typist's brief says so,
  and the Mason checks it at the review. Run `pnpm --filter=api exec mikro-orm schema:update
  --dump` against a migrated database to see the difference without writing a file.
- **A "final" status needs a reason.** When a plan makes a state final (`failed`, `paid`, and so
  on), the work document says why it is final and lists every input that can reach it. The Mason
  and the `code-review` reviewers check that list. A state reachable from an input nobody listed
  is a defect. The same goes for a computed state that the spec calls permanent: the plan lists
  everything that can undo it. In GRO-5, the plan named one way to undo the supplier lock, and the
  review found two more.
- **The plan names the first failing test.** For each step, the plan says which seams get a
  failing test first. The Typist shows the test red before making it green. A step with no red
  test is reported, not ticked. Write the step's first failing test file before any production
  file of that step; a test written after the code has to be made red by breaking the code, which
  proves less.
- **A guard test is not a first failing test.** A test that guards against a regression (a query
  count, "nothing new shows") passes before the code exists, so it cannot go red. The plan marks
  it as a guard and names another test as the step's first failing test. In GRO-7, the plan named
  a query count test as a first failing test, and it never went red.
- **A browser test of a path that is all API is not a first failing test** once the API step is
  done: it passes at once. The plan names another test, or says the browser test is proved by
  breaking the code.
- **Typecheck before a green commit.** Vitest runs the tests without checking types. Before a
  green commit, the Typist runs the typecheck of each package it touched (`pnpm --filter=<package>
  typecheck`). In GRO-7, step 2 was committed green with a broken typecheck and needed a fix
  commit.
- **Who writes the corrections.** The Architect writes the "Corrections at the reading" section of
  the work document, signs it, and dates it. The Mason rereads the file before editing it, because
  `oxfmt` may have reformatted it.
- **A change to a human's line is signed.** When anyone but the human changes a line in a 🧑 zone
  of a spec (for example an Architect who corrects a criterion at the plan reading), the change
  carries who made it and the date, and the old text stays struck above it. The human's
  confirmation, when it comes, is written on the same line with its date.
- **Running the E2E suite.** The disposable stack binds Postgres on 5434 and the mail container on
  1093 and 1043. Before `pnpm e2e`, run `docker ps` and look for another project on those ports.
  If one is there, say so; never stop another project's container.
- **Playwright browsers.** Never run `playwright install` on your own: report the missing browser.
  Playwright deletes the builds it judges unused from a cache that every project on the machine
  shares. When told to run it, set `PLAYWRIGHT_SKIP_BROWSER_GC=1`.
- **Long gate commands.** `pnpm lint`, `pnpm test` and `pnpm e2e` run past the shell's 120-second
  limit. Run them in the background and write the full output to a log file. Read the log, never a
  filtered copy: a filtered run once lost the failure messages of flaky wallet tests.
- **Formatting.** Format only the files you changed, by name: `oxfmt <file> <file>…`. Never give
  it a folder: a folder run rewrites every unformatted file in it (lot 7 rewrote an unrelated
  page). `oxfmt` fails with "Expected at least one target file" on a very long list of paths, so
  pass them in batches of a few files. `pnpm fmt:check` fails on files that were already
  unformatted: look for your own file names in its output, not at its exit code. In a review, a
  line that `oxfmt` rewrapped in a file the task touched is not a finding.
- **Docs front matter.** A colon in a `description` breaks `astro build`. Quote any description
  that holds one, and run the documentation build when you add a page.
- **Forms.** `frontend.mdx` asks for react-hook-form. A small dialog with one or two fields may use
  `useState`, as the wallet dialogs do. Anything with validation across fields uses react-hook-form.
- **Local ports.** Port 5111, the dev database port in `.env`, belongs to another project's
  Postgres on this machine, and no grocery dev database exists. Never run `pnpm docker:up` or
  `db:fresh:seed` against `.env` without checking `docker ps` first. For manual checks, use the
  disposable E2E stack (see `apps/documentation/src/content/docs/guides/web-spa-e2e.mdx`, "Manual
  checks on the E2E stack").
- **Known flaky tests.** The API tests no longer fail at random. Their cause was another program
  answering on the test app's port, fixed in November 2026 ("The test app listens on 127.0.0.1" in
  `apps/documentation/src/content/docs/guides/api-testing.mdx`). An API test that fails once and
  passes on the rerun is a real signal: report it with its log, never just rerun it. The browser
  suite still has known flaky tests: the accounting period test (`accounting.spec.ts`, the period
  picker under load) until its own task fixes the race, and `account.spec.ts`,
  `admin-inventory-stock.spec.ts` and `wallet-topup.spec.ts`, which each failed once under a full
  run on 2026-11-26 and passed alone, cause not found. For those, rerun once and say so in the
  report. Do not hide it, and do not edit the test.
- **Prove the red at once.** As soon as a step's first failing test has run red, the Typist writes
  the red log's name and its error line in the worklog, before any production file. On a long step,
  commit the test file with that line. After a stop, file times are no proof of the order. "Module
  not found" is not a red: it only says that the file does not exist. In that case, break the
  finished code once per behaviour, and write each error line in the worklog.
- **Editing files.** Use the editing tools or a short Python script. `sed -i ''` fails on this
  machine, where the `sed` on the path is GNU.
- **Mockup numbers in the slice spec.** The reference canvas is private to the project owner, so
  agents cannot open it. A slice spec copies the numbers it needs from the mockup: sizes, colours,
  and which action is primary.

<!-- chisel:begin -->
<!--
  chisel managed block. Everything between the `chisel:begin` and
  `chisel:end` markers is written by `chisel init` and rewritten by every
  `chisel update` — hand edits made inside are lost at the next update.
  Everything outside the markers is yours; chisel never touches it.

  To adjust the workflow for THIS project only: write your instructions
  outside the markers (they take precedence for your agents, the block
  stays as-is). To change what the block says for every equipped project:
  edit `socle/templates/AGENTS-block.md` in the chisel repo — this text is
  copied verbatim from that file.
-->

**Always** — follow `.agents/discipline.md`. It is the ambient core: it
applies to every conversation, with or without a task artifact, and its first
rule tells you what to read before acting.

**For real, scoped, multi-step work** — follow `.agents/workflow.md`. It
takes one task from its intent to its commit and pull request, in prose:
the roles, the steps, where the work stops, the tracker and the statuses.

- By default you are the **Architect**: you read the task, write or sharpen
  the spec, launch a Mason, read its plan, and bring the key questions to
  the human.
- Launched as a **Mason** or a **Typist**, follow the brief you were
  given and the matching steps of `.agents/workflow.md`.
- Merging and publishing follow the merge and publish section of
  `.agents/project.md`. By default they wait for the human's explicit word
  on that very action.

Paths (task workspace, templates, journal, tracker, gate commands) resolve
through `.agents/project.md`. The vocabulary and the model tiers are
`.agents/reference.md`; the reasoning is `.agents/methodology.md`. This block
only routes; the socle at `.agents/` carries the content.
<!-- chisel:end -->
