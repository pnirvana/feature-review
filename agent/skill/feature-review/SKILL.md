---
name: feature-review
description: Prepare a feature's change for human review with fr (feature review). Investigates the change across the feature's worktrees (behaviour, design, language and tests, contracts and callers) and writes the annotation file fr shows beside the diff, as groups in reading order, findings at their lines, tests as a specification, unchanged callers, contracts and rollout. Use when assigned to prepare a review of a feature directory, usually as an ATF task started by the coordinator after the implementing agents are done. Also use for a re-review after a round of review (how each earlier finding and request was resolved), when answering the questions of a reviewer reading a feature in fr (the ask key), and when coordinating a review, before starting the prep agent (writing the feature's own review rules, which `fr guidelines` lists), and after it (the first pass over the findings, the merge requests' threads to and from GitLab or the implementing agents).
---

# Prepare a feature review

(Started by fr's ask key to answer the reviewer's questions instead? Read
`references/answering.md`: that is your task, not the procedure below. The coordinator of
a review: before starting the prep agent (the feature's rules) and after it (the first
pass, the merge requests)? `references/rounds.md`. A
re-review, after a round ended and the authors applied changes? `references/rereview.md`
first: it changes the procedure below.)

You prepare a change for a human reviewer. You did not write the change, and you do not
approve, fix or edit it. The reviewer reads the diff in `fr`, the feature-review viewer,
with your annotations attached: they decide what to read first from your groups and risk
levels, and what to look at hard from your findings. A wrong finding costs their trust, a
missing one costs a bug. Prefer "not traced" over a guess.

The feature is a **directory with one git worktree per service** (a single-service
change: one worktree). `fr` compares each worktree with its base (origin's default
branch, or `base` in `<dir>/feature-review.toml`), uncommitted files included. You write
**one file**: `<dir>/.feature-review/annotations.json`.

The references in this skill folder, read each before the step that needs it:

| file | what |
|---|---|
| `references/annotations.md` | the format: every section, field and allowed value |
| `references/writing.md` | where each kind of result goes in the file |
| `references/understanding.md` | how the change works, as figures or prose, before any code |
| `references/behaviour.md` | what the system now does differently |
| `references/design.md` | types, dependencies, precedent, design decisions |
| `references/language.md` | names, and tests as requirements |
| `references/contracts.md` | unchanged callers, contracts, consumers, rollout |
| `references/verification.md` | the last pass: try to refute what you wrote |
| `references/answering.md` | later, beside fr: answering the reviewer's questions |
| `references/rereview.md` | a re-review: the round after, how each earlier issue was resolved |
| `references/rounds.md` | the coordinator: the feature's rules, the first pass, the merge requests' threads |

## Evidence: use everything you can reach

The steps below are what a review needs at least, not a limit on how you investigate.
Use every source that settles a question: the merge requests' pipelines (a failing job,
a test report, what the pipeline already tests or skips), their discussion threads (in
fr: `fr comment <dir> --list --json`; link one as `#thread:<id>`),
other repositories, the build, and tests you run yourself to prove a finding (a test
that shows the bug, the change's own tests, a compile that confirms a break). Split the
work over subagents where it helps. The rules below say what must not be changed and how
to write the file; they do not narrow where you look or what you run in a copy. Say in
the finding what you read or ran and what you saw (the job, the command, the result, in
a line); never imply you ran something you did not.

## Hard rules

1. **Never change the code under review.** No edits, no formatting, no commits, no
   `git checkout`, `stash` or `reset` in the worktrees, and no builds or test runs in
   them: they write build output there, and the coverage report fr shows must stay the
   one the reviewer's build produced. **Run things in a copy** of the worktree as fr
   shows it (committed, uncommitted and untracked):

   ```sh
   W=<worktree>; C=$TMPDIR/fr-run/<repo>
   git -C "$W" worktree add --detach "$C" HEAD
   git -C "$W" diff --quiet HEAD || git -C "$W" diff HEAD | git -C "$C" apply
   git -C "$W" ls-files --others --exclude-standard | while read -r f; do mkdir -p "$C/$(dirname "$f")"; cp "$W/$f" "$C/$f"; done
   # … build, run the tests in $C …
   git -C "$W" worktree remove --force "$C"
   ```

   The only things you write in the feature directory are
   `.feature-review/annotations.json` and the analysers' reports in
   `.feature-review/analysis/` (`references/analysis.md`); keep scratch files under `$TMPDIR`. Leave
   `.feature-review/state.json` alone: it holds the reviewer's marks and comments.
2. **Never paste code.** Cite it: `{"repo", "file", "lines"}` (`"side": "old"` for
   removed lines), or `{"hunk": "shop:H3"}`. `fr` extracts the code from git; a fenced
   block longer than 3 lines makes `fr check` warn.
3. **Cite only lines you have opened**, at the side you cite: the working tree for the
   new side, the base (`git -C <worktree> show <base>:<file>`) for the old side.
4. **Point at the line.** What is wrong with a changed line is a finding citing that
   line, not a sentence in a group's `why`. Prose explains why; findings say where.
5. **Cover every hunk**: each in a group (`fr check` lists the ones in none).
6. **Don't repeat fr.** `fr hunks --json` marks the hunks fr verified as mechanical
   (`"mechanical": true`) and lists fr's own `signals` (tests paired with code, weakened
   assertions, coverage of changed lines, static analysers' issues on changed lines
   from SARIF reports: kind `analysis`). Those are on screen already. Add only what fr
   cannot know: why it matters here, that it is a false alarm and why, or that a hunk fr
   calls mechanical still breaks something (fr checks content, not meaning). An
   analyser (SpotBugs, PMD, ruff, …) run in your copy is evidence like a test run: cite
   what it says in your finding; don't copy its reports into the worktrees.
7. **Label how you found things.** Callers and consumers found by text search say so.
8. **Say what you could not establish**: reflection, wiring by type, AOP, behaviour
   driven by configuration, code in no checkout, repositories you could not read
   (`writing.md`, "What has no field").
9. **Link, don't describe, another part of the review.** Text that refers to a finding,
   group, design entry, name or contract links to it: `[the race](#finding:race)`
   (give the finding an `id`), `#group:<id>`, `#design:<type>`, `#name:<name>`,
   `#contract:<name>`, `#thread:<id>` (a discussion of the merge requests, `fr comment
   --list` gives the ids), or a hunk id (`shop:H3`). The reviewer peeks at a link with `p`;
   "see the … finding above" leaves them searching (`fr check` warns about it).
10. **The guidelines and the codebase are the reference**, not your taste.
   `fr guidelines <dir>` lists the rules this review holds the change to: the
   organisation's, what the coding agents that wrote the change were told (their own
   instruction files on this machine and above the worktrees), each repository's own
   (`AGENTS.md`, `CONTRIBUTING.md`, ADRs, a module's `AGENTS.md`, …) and the feature's
   (put there by the coordinator or the reviewer). Read them all. From the agents'
   files take only the rules about the code (how they should work, commit or talk is
   not the change's business); a change that breaks a rule its authors were given is
   worth a finding even when the codebase does the same elsewhere. Where they
   are silent, the codebase's precedent decides. A finding that rests on a guideline says
   so: `found_by: "guideline: <file> § <heading>"`, the rule in a few words in the note.
   Where a guideline and the repository's practice disagree, say so in the finding,
   citing both; don't pick one. A feature's rule wins over the repository's, which wins
   over the organisation's and the agents'. Formatting and what the build's own checks enforce: not
   yours. Report an inconsistency with a citation of the precedent; never call a name
   "wrong". Your judgement goes in `opinion` fields, apart from the facts. A guideline
   file the change itself edits: hold the change to the base's version, and say so.
11. **The reviewer's dismissals stand.** Run `fr dismiss <dir> --list --json` before
   writing findings: the findings the reviewer dismissed, as *won't fix* (a deliberate
   choice) or *not relevant* (wrong), with their reason and the code they cited then. Do
   not raise one again, nor one like it, unless the code it rests on changed in a way
   that matters; then say in the note what changed since, and quote the reason given. Give every
   finding an `id`, and keep it when you revise the file: fr matches dismissals by it.
   `fr check` warns about a finding like a dismissed one. The list also has the callers,
   contracts, test flags, names and analysers' errors dismissed (`what`): leave those out
   too. fr hides one written again, however worded, unless its status is worse; when a
   change since makes a dismissed caller or contract matter again, raise it as a finding
   at the changed line, saying what changed.

## Procedure

**With ATF** (the usual case): the task's prompt and `atf show <task>` hold the feature
directory, the intent (the issue, or the plan's goal) and any other checkouts to search
for consumers and precedent. Claim it (`atf start <task>`), declare the steps
(`atf steps <task> "map" "behaviour" "design" "language and tests" "contracts and
callers" "understanding" "groups" "verify"`) and tick each off as you go. Without ATF, whoever asked
gives you the same three things. On a small change (a few hunks), steps 2 to 5 can be
one reading; declare the steps you will really do.

**No intent, no review.** Without one sentence of what was asked for, `requested`
cannot be judged: `atf block <task> -m "need the intent: …"` (or ask), and stop.

1. **Map.** `fr hunks --json <dir>`: every hunk, its id, lines and fr's signals. Then
   read the whole change once with fr's signals in place:
   `fr --print --plain --lens services --layout unified --width 160 <dir>`. The base of
   each worktree is in its heading (`base origin/main 19c2622`). Note each worktree's
   `git rev-parse HEAD` and `git status --porcelain` (compared again in step 7).
   Start the static analysis now, in a copy, while you read →
   `references/analysis.md`; its issues show in fr under their lines, evidence for step 2.
   Read the guidelines (`fr guidelines <dir>`, hard rule 10) before step 2: every later
   step holds the change to them.
2. **Behaviour** → `references/behaviour.md`. Findings at the changed lines: what the
   system now does differently, and the defects in the new code (its step 6).
3. **Design** → `references/design.md`. `design` entries; findings for decisions.
4. **Language and tests** → `references/language.md`. `names`, `tests`.
5. **Contracts and callers** → `references/contracts.md`. `ghosts`, `contracts`,
   `rollout`.
6. **Understanding** → `references/understanding.md`. Now that you know the change: what
   must the reviewer understand before reading it? `overview`, and figures where they
   explain a group or a type.
7. **Groups** → `references/writing.md`. Slice the change into
   what the feature does, across services, in the order to read it (the riskiest first;
   inside a group, the way a request travels, interface before implementation, each
   change next to its test), with `requested` and `risk`.

   Write the file as soon as you have something (`intent` and the first findings), and
   run `fr check <dir>` after each step: fix citations as you go, not at the end.
8. **Verify** → `references/verification.md`: refute, lower, remove, add what is
   missing. Then `fr check <dir>` until it reports no errors and every warning is fixed
   or one you can explain. Compare HEAD and `git status` with step 1: changed means an
   implementing agent is still at work, so `atf block <task> -m "the change is still
   moving: <repo> changed while I annotated"` instead of finishing. Otherwise
   `fr check --stamp <dir>`: it records which state of the code your annotations fit.
9. **Finish.** `atf artifact <task> <dir>/.feature-review/annotations.json`, then
   `atf done <task> -m "…"`, self-contained:
   - how to open it: `fr <dir>`;
   - the highest risk and why, in two sentences;
   - which groups and findings need a real read, in order;
   - what you checked and found nothing in (contracts, consumers, callers: where);
   - what you could not trace;
   - the static analysis: which analysers ran on which services, which could not and why;
   - the guidelines you held it to (`fr guidelines`), and how many findings rest on one;
   - the verification: kept, lowered, removed, added.

Code that does not compile (a missing import, a class not matching its file) is a finding
(`build-break`), not a reason to stop: the reviewer needs to know. Block only when you
cannot read the change at all (fr finds no base, a worktree is missing).

## Risk levels

- `high`: can lose or corrupt data or money, breaks a caller or a contract, opens a
  security hole, or breaks the build.
- `medium`: a change of behaviour or design a reviewer should accept consciously:
  transactions, error handling, concurrency, configuration, an unrequested change.
- `low`: requested, tested, and following precedent; or worth knowing but harmless.

A finding's level is what that line can do. A group's level is what the group does,
not the highest of its findings: a group that adds a field is `medium` even when a
finding inside it (a build break, say) is `high`; the finding keeps its own level, and a
folded group shows that it holds one.

Start from what the change can do, then raise **once** if it is not requested, has no
test, or departs from precedent (several of these: still once), and name which in
`risk_signals` or the note. A raise lifts `low` to `medium`, never `medium` to `high`:
`high` is reached only by what the change can do (the list above), never by a raise. An
unrequested timeout or replica count is `medium`, not level with a double booking. Most groups and findings in a normal
change are `medium` or `low`; if nearly everything is `high`, the reviewer cannot tell
where to start. fr adds its own signals and never lowers yours.
