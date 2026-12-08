# Feature review: what we found out so far

Notes from a design discussion held in the ATF project (`~/Dev/agent-task-framework`), on
2026-11-20 and 2026-11-21, before this project existed. They record the problem, the
decisions taken, the approaches rejected and why, and what is still open. Nothing is
built yet.

## 1. The problem

Agents now write most of the code. A feature is implemented **in one go across all the
microservices it touches**, not as many independent changes. Agent reviews run on it
first and their fixes are applied. The **human review comes last**, and it is the
bottleneck:

- there is a lot of code at once, spread over several repositories;
- reading it all, top to bottom, is slow and taxing;
- skimming it risks missing a fatal error.

The goal: make reviewing a large, agent-written change **faster and less taxing, without
raising the risk of missing what matters**. The tool supports the human reviewer. It
does not review the code itself, and it does not approve anything.

Before agents, each service's change was reviewed in isolation. That had its own risk:
the reviewer had to keep all the other changes in mind. Reviewing the whole feature lets
it be checked for consistency as a whole, but it means more code at once.

## 2. Setting

- **The layout:** a parent directory named after the feature, with one git worktree per
  affected service as a child. A change to a single repository uses the same layout,
  with one worktree. The tool has a single case: a parent directory with N worktrees.
- **The base:** per worktree, the merge base with the repository's default branch at
  `origin`. Rarely, a feature branch is the base instead, so there is an optional
  override (e.g. a small manifest in the parent directory).
- **Code access:** the agent can read **all** repositories of the system, not only the
  changed ones. This matters for consumers, callers and precedent (§5, §6).
- **The stack (target machine):** Java and Spring services, DDD, Maven, but polyglot:
  Groovy/Spock tests, Python, Ansible, Helm, Kubernetes and more (§13). Agents run with
  Pi on a devpod, inside herdr. This project defines the format and the method, and
  ships a reference agent (`agent/`, decided 2026-11-22): a dedicated agent that
  prepares the review, started by the ATF coordinator after the implementing agents
  are done, never the agent that made the change. It is adapted on the target machine.

## 3. The core decision: code first, notes on top

**The changes are at the centre, as in a diff view.** Explanations, risk and design
notes are attached to the code they describe, and grouped with it.

Why:

- **The code is the ground truth.** A narrative-first review invites the reviewer to read
  the story and trust it. The agent shares the blind spots of the code it wrote or
  reviewed. Next to the code, a wrong explanation shows.
- **Nothing can be left out:** every hunk is on screen by construction.
- **It matches how review works:** the reviewer verifies code, not an essay about it.

Rejected: **a document-first briefing**, the review written as a Markdown document that
cites code. ATF built one (SPEC §16 there), and it showed the problems above: the reader
follows the narrative, and completeness has to be checked separately. Its parts are
reusable (§11).

## 4. Triage: glance over the safe parts, focus on the risky ones

The reviewer should be able to skim non-critical areas. But if the agent alone decides
what is critical, its misjudgement becomes the reviewer's blind spot. Fatal errors hide
in the "trivial refactor" and the "just config". So:

- **The risk comes mostly from facts that can be checked**; the agent's judgement only
  adds to it.
- **Verified mechanical changes** can be skipped safely: whitespace or formatting only,
  moved code (git's `--color-moved`), pure renames (an AST-level diff). A tool proves
  these.
- **Claimed mechanical changes** (only the agent says so) are shown collapsed, but
  marked "claimed, not verified".
- **These signals raise the risk, whatever the agent thinks:**
  - money, authorisation, persistence, transactions;
  - public contracts, serialization, migrations;
  - deleted conditions or checks, changed exception handling;
  - concurrency;
  - changed lines that no test covers;
  - a test changed in the same change as the code it tests.

## 5. Absence: what should have changed and did not

A diff cannot show missing code, yet many fatal errors are exactly that:

- a second caller that still assumes the old behaviour;
- a consumer in another service;
- a missing migration;
- a `switch` that lacks the new case.

**Ghost hunks:** the unchanged call sites and consumers of changed signatures,
behaviour and contracts, shown in place with a note on whether each is still correct.
They are searched in **all** repositories of the system. This is where an agent's
investigation adds the most.

## 6. Across services

The whole-feature review can show what isolated reviews could not:

- **Contract pairs:** a producer's change to an event, API or schema, shown next to its
  consumers' changes and the consumers that did not change. The tool compares the field
  added on one side with the one read on the other (types, optionality, defaults).
- **Consistency:** a domain concept carries the same name, validation and rules in every
  service. The names list (§8) works across services, so drift such as `refundId` in
  one service and `reversalId` in another stands out.
- **Groups by feature slice, not by repository:** a group like "idempotent refunds"
  spans gateway, refund-service and ledger, in call order, so the reviewer reads the
  flow as a request travels. The per-repository view stays as a second lens.
- **Compatibility and rollout.** This is a risk the one-go review hides: it invites
  assuming the feature ships as one, but each service merges and deploys on its own, so
  old and new versions run side by side for a while. Fatal errors live in that window:
  - a consumer deployed before its producer;
  - a required field the old version does not send;
  - a renamed event nobody listens to yet;
  - a migration that breaks the old code still running.

  So the tool needs a view of every contract change marked backward compatible or not,
  the deploy order it requires, and what happens when only some services are deployed.
- **Merging stays per repository:** review marks and comments keep their repository and
  hunk, so they can map back to each service's PR, and perhaps be posted there later.

## 7. Design

The reviewer must be able to assess design changes, especially in the domain. Agents
often get this wrong: responsibilities that are poorly abstracted, or abstractions that
are not needed. A diff shows lines; design shows in structure. So there is a **design
delta** above the hunks, in mostly factual terms:

- **Types and responsibilities:** each new or changed class or interface, with its
  one-sentence responsibility and its layer (domain, application, infrastructure). A
  responsibility that needs an "and" is a hint.
- **Dependencies:** the edges added between types and packages, and their direction. A
  domain type that now depends on infrastructure shows at a glance.
- **Signs of unnecessary abstraction:**
  - an interface with one implementation;
  - a pass-through layer that only delegates;
  - a factory or strategy with one variant;
  - a generic type parameter used with one type.
- **Signs of misplaced responsibility:**
  - logic that belongs on an entity or value object but sits in a service (an anemic
    domain);
  - one rule implemented in two places;
  - a domain concept kept as a bare primitive.
- **Precedent:** how the codebase already solves the same problem, cited. "This
  introduces a new pattern" is information the reviewer needs before judging whether it
  is justified.

Each design element links down to its hunks.

**Caution:** the agent is weakest at judging design honestly, because the same kind of
model produced the poor abstraction. So the design view shows **facts and signals**,
labels any agent opinion as an opinion, and leaves the judgement to the reviewer.

## 8. Naming

Names should reveal intent and match the domain's language, and that applies to tests
too. Names are spread over hunks, so they are hard to judge one hunk at a time.

A **names list** shows every new or renamed type, method, field and test side by side,
across all services. Next to each name:

- the domain term it should match, taken from a glossary, the design docs and the
  existing code;
- a flag when the name is technical rather than domain language
  (`RefundHandlerManager`), or differs from what the codebase already calls the same
  thing.

## 9. Tests

Changes to test code need special attention, so that tests weakened to make faulty code
look good are easy to spot.

- **Tests as a specification.** Show the added, changed and removed tests as sentences,
  grouped by behaviour. Someone who knows the domain should recognise the requirements
  in them. Each test's intent is explained.
- **Name against assertion.** A test named "rejects a refund over the order total" that
  only asserts that nothing was thrown is flagged.
- **Weakening signals, detected mechanically:**
  - an assertion removed or loosened (`assertEquals` becoming `assertNotNull`, an exact
    value becoming `any()`);
  - **an expected value changed in the same change as the production code** ("the test
    was made to match the code"): the reviewer decides which side is right;
  - a test deleted, `@Disabled` or skipped, or given a longer timeout;
  - a new mock of the unit under test, a catch-all exception, a regenerated snapshot.
- **Objective checks:**
  - **The new and changed tests are run against the base code.** A test for a behaviour
    change must fail there; if it passes on the old code, it does not test the change,
    whatever its name says.
  - **Mutation testing on the changed lines only** (PIT for Java can limit itself to
    changed code). Line coverage says the code ran; mutation testing says a test would
    notice if it were wrong.
- **A coverage view, of the changed lines only.** Overall coverage says nothing about the
  review. Each changed line gets a gutter mark: covered, not covered, or covered but its
  mutants survive. Coverage comes from the build's JaCoCo report, per service.

## 10. Lower cognitive load

- **The map first:** one row per feature group (services spanned, risk, size, verified
  mechanical, test status, ghost hunks) and one per service, so the reviewer sees the
  shape of the work before reading a line.
- **A reading order instead of file order:**
  - interface before implementation;
  - each code change next to the test that pins it down;
  - the riskiest group first, while attention is fresh.
- **A time budget by risk:** verified mechanical groups get a glance, risky ones a full
  read. Reviewed marks show what is left.
- **Upstream:** smaller, sliced changes would shrink every review. That can be steered
  when the work is planned, not when it is reviewed.

## 11. How the tool will be judged

By **using it on real changes in daily work**, not by a proof of concept. Picking
representative agent changes by hand is hard, and they would not cover every aspect. So
the first version must be usable day to day, cheap to change, and must collect its own
evidence: a **feedback key** that, while reviewing, records "helped", "missing" or
"wrong" at the current location, to read back after a few weeks.

## 12. The first version (proposed)

Built in this order, each step usable on its own:

1. **A diff-centred viewer over a parent directory.**
   - It discovers the worktrees, finds each base (§2), and shows the hunks of all of them.
   - It has groups, reviewed marks per hunk and per file, and comments anchored to a
     line, all keyed by repository and hunk.
   - Diffs look like diffview's: side by side, soft line backgrounds, the changed part of
     a line stronger.

   **Built (2026-11-21), on branch `viewer`:** `fr <dir>` (README.md). The change is the
   base against the working tree, so uncommitted and untracked files are included and
   marked. Groups are by service and file until step 2 brings feature groups. Not yet:
   live reload (`r` reloads), feedback key (step 4). Highlighting covers each hunk plus
   20 lines above it, since `bat` is slow on whole files.
   **Large changes (2026-11-24).** Measured on synthetic features of 10k, 43k and 108k
   changed lines: moving and scrolling stayed instant, but every fold, mark or hide
   rebuilt and re-rendered all rows (0.3 s at 43k lines, over 1 s at 108k), and the
   highlighting of the whole change was kept in memory (about 3 GB at the peak at 108k,
   near Node's default limit). Now a hunk's rendered code is cached until the width, the
   layout, its file's highlighting or coverage changes (a fold: about 50 ms at 43k lines,
   200 ms at 108k), and files are highlighted as they come near the screen, keeping 40,000
   highlighted lines (the heap: 120 MB at 43k, 350 MB at 108k). `fr --print` still
   highlights everything.
2. **An annotation file written by the agent.** The format is defined here; the
   investigation is done by the agent definition on the target machine. It holds:
   - feature groups across services, each with its "why" and risk;
   - the design delta (§7);
   - the names list (§8);
   - test intents (§9);
   - ghost hunks (§5);
   - contract pairs, and the compatibility and rollout notes (§6).

   Every claim cites file and lines (the tool extracts the code from git; nothing is
   pasted).

   **Built (2026-11-21), specified in `docs/annotations.md`:** `fr hunks`, `fr check`,
   the groups lens, ghosts and test intents under their hunks, the overview (`m`) with
   design, names, contracts and rollout.
3. **Cheap objective signals:**
   - verified mechanical changes;
   - tests changed together with code;
   - assertion heuristics;
   - coverage of the changed lines from existing JaCoCo reports.

   **Built so far (2026-11-21), `src/signals.mjs`, README "What fr checks itself":**
   verified mechanical (whitespace only, moved anywhere in the change, renamed only; a JVM
   file moved with only its package line and explained imports changed, and the imports
   that follow it elsewhere, added 2026-12-04),
   folded like reviewed hunks; tests paired with their code by name, with "its test not
   changed", "no test found" and "existing test changed with its code"; assertion
   heuristics (`src/asserts.mjs`: removed, loosened, expected value changed, disabled,
   catch-all, longer timeout, a new test that asserts nothing); JaCoCo coverage of the
   added lines (`src/coverage.mjs`: reports found or configured, merged, not trusted when
   older than the file). Step 3 is complete.

   **Added (2026-12-04): static analysis of the changed lines** (`src/analysis.mjs`).
   The company's Sonar runs in CI and does not comment on the merge requests; reading its
   results needs a personal token, which stays off the devpod. Instead, fr reads SARIF,
   which most analysers write (SpotBugs, PMD/CPD, Checkstyle, ruff, Semgrep,
   ansible-lint, kube-linter): one reader, polyglot. As Sonar's "new code": only the
   issues on lines the change added, under their line, a layer of their own (`f 7`);
   not on mechanical hunks; not trusted when older than the file. Rejected: running
   Sonar's own analyser locally (no supported command line: fragile), and a baseline run
   on the base commit (lines the change added are already what Sonar calls new). Open:
   which analysers and rule sets come close to the company's Sonar profile without
   noise (PMD's defaults are noisy). Decided the same day: the prep agent runs the
   analysers (in a copy; skill `references/analysis.md`), since no repository can be
   relied on to have them configured; its reports go in `.feature-review/analysis/
   <worktree>/`, and `fr check` warns when a service with changed code has none or an
   old one.

   **Decided while building (2026-11-21): findings sit in the diff.** The reader looks at
   a change and is made aware there of everything smelly about it. fr's line signals,
   the agent's `findings` (new section), test flags and unchanged callers that cite
   changed lines are shown under those lines, with a gutter mark (`src/inline.mjs`);
   prose that explains why stays above the code. Quoting a changed line in a note below
   the hunk made the reader match it to the diff: too much load.
   Pure identifier renames (an AST-level diff) are not verified yet.
4. **The feedback key** (§11). Built (2026-11-22): `!` records helped / missing /
   wrong at the cursor, with a note, in one append-only log for all features
   (`$XDG_STATE_HOME/feature-review/feedback.jsonl`, `src/feedback.mjs`); each entry
   keeps the kind of thing it was about, its location and the text shown. `fr
   feedback` counts them by kind and lists the notes. One log rather than one per
   feature: the point is to read across features, and a feature's directory goes away.

5. **Asking the agent while reviewing** (added 2026-11-23, after a first real review:
   questions come up while reading, and the review needs a way to ask them). Built:
   `A` opens the multi-line field; fr sends the question, with where the reviewer is, to
   an agent in a herdr pane beside fr (`src/agent.mjs`, `herdr agent prompt`), starting
   it on the first question. The answer comes in the agent's pane; answers worth keeping
   go into a new section, `explanations`, shown under their line (EXPLAINED), or under
   the overview entry they were asked on, and in the overview's Questions tab, hidden
   with `f` `5`. Decided:
   - **The chat stays in the agent's pane**, not in fr: the agent already has a chat
     interface, and fr stays without a model and without dependencies. Any agent herdr
     knows works (`agent.kind`).
   - **Never another agent.** The agent is identified by the pane fr started it in
     (`.feature-review/agent.json`), not by name; its name is `fr-<feature>`, numbered
     when taken, so it clashes with no agent named after the feature.
   - **The place travels with the question**, and fr keeps the cursor in
     `.feature-review/cursor.json`, so "this line" typed into the agent's pane works too.
   - **Answers apart from findings**: the prepared review stays as it was verified; a
     problem found while answering is raised with the reviewer, who decides.
   - **No answer goes missing** (from the first test: the agent answered a question about
     a line only in its pane). fr keeps each question it sends, with an id, in the review
     state and shows it at its line (ASKED) until an answer with that id is in the file;
     the agent answers every question from fr in the file too. The answer shows the
     question above it, in a hue and tint of its own, apart from the prepared review.
     It is shown where the question was asked, across the whole width, not under the
     end of the range it cites (a call graph citing a whole method landed a dozen lines
     below, in the right half of the split view, and looked lost).
   - **Folding a note** (space on it): any note, not only answers, folds to one line
     that says so, and the header counts the folded ones, so none is forgotten. Kept for
     the session only.
   - **Deleting an answer** (`x`) is the reviewer's: kept in the review state, not done
     in the agent's file. The agent rewrites that file whole and would bring a deleted
     entry back; and fr writing a file another process writes invites lost updates.
   - **An agent definition** (`agent/agents/feature-review-ask.md`, as for the preparing
     agent): its model, thinking level, tools and instructions in one place, found by
     name as ATF finds definitions, so a user or project copy overrides fr's;
     `agent.model` overrides the model alone.
   - **A fresh agent**, briefed by the annotation file, rather than the preparing agent's
     session (long, near its context limit). Resuming that session is possible (herdr
     records it) and may be offered once tried on real reviews.

Later: running the changed tests against the base, mutation testing on the changed
lines, and comments as questions answered in place (collected while reading, answered
in one go). Comments in the per-service merge requests, and several rounds of review:
§15.

## 13. Decisions on the former open questions (2026-11-21)

- **The stack is polyglot, not only Java.** Besides Java/Spring/Maven: Groovy with Spock
  for tests, Python, Ansible, Helm, Kubernetes manifests, and more. So:
  - the viewer and the annotation format are language-neutral;
  - detectors are pluggable per language or file kind, and a file kind without a
    detector simply gets no verified signal (never a false "safe");
  - the signals that work for any text come first: whitespace-only, moved code;
  - test heuristics (§9) need one variant per test framework: JUnit/AssertJ/Mockito,
    Spock (`then:`/`expect:` blocks, `thrown()`, `_` matchers, `@Ignore`), pytest;
  - infrastructure files (Helm values, manifests, Ansible) are part of the rollout view
    (§6): replicas, resources, probes, config keys and secrets read by the code.
- **Runtime:** Node.js (ESM), no dependencies, reusing ATF's rendering (§14). Heavier,
  language-specific detectors may be external tools the viewer calls, emitting JSON.
- **Two machines.** It is developed on a private machine. It is used on a corporate
  machine (the devpod), where installing tools may not be allowed. So the tool must
  run with only what is already there (git, Node, the build's own toolchain), and any
  external tool is optional: a missing one means a missing signal, never a failure.
- **Annotation format:** JSON. Claims reference code as `{repo, path, lines}` ranges on
  the head (or the base, for removed code); the tool maps ranges to hunks. Ghost hunks
  use the same form on unchanged lines. Agents never compute hunk keys.
- **Who runs the agent:** a separate command writes the annotation file; the viewer reads
  it and reloads when it changes. The agent in a herdr pane answering questions: §12 step 5.
- **Front end:** a terminal UI first. Neovim may come later over the same data.
- **Reading cited code without leaving the place** (2026-11-24): notes cite other code
  (callers, consumers, precedent) and name types in prose, and reading it meant jumping
  away or expanding it inline, which pushed the review down. Decided: a peek pane (`p`),
  as an IDE's "peek definition": over the lower part of the screen, the diff left as it
  was, `esc` back exactly there; `⏎` goes into the change with `gt` back. What a note
  points at: its citations, then files its prose names, then types and members found by
  their declaration with `git grep` (marked as found by name). Rejected: expanding inline
  as the main way (grows with every citation), jumping (loses the place), the editor
  alone (another tool; kept as `o` from the peek).
- **Links between parts of the review** (2026-11-25): notes refer to other findings,
  groups and entries ("see the check-then-act finding on `RefundService`"), and only
  groups had ids. Decided: Markdown links to anchors (`#finding:<id>`, `#group:<id>`,
  `#design:<type>`, `#name:<name>`, `#contract:<name>`; findings gain an optional `id`;
  hunk ids as they stand), resolved by `fr check`, which also warns about references in
  words only, so the preparing agent fixes them in its loop. The same `p`: a link is a
  place in the peek's list, shown as the review shows that part, `⏎` goes there, `gt`
  back. Rejected: matching a description to a finding by its wording (right sometimes,
  wrong without a sign the other times).
- **Glossary:** the code is the single source of truth. The names list (§8) compares
  names against what the existing code already calls the same thing. Whether a
  maintained glossary is worth it is undecided; if so, it is a separate project.
- **Review state:** a hidden directory in the parent directory, keyed by repository and
  stable hunk key.

## 13a. Still open

- How groups, ghost hunks and contract pairs reference code in detail (the schema).
- What is available on the corporate machine. Known (2026-11-21): Node 26.4.0, `bat`,
  an internal npm registry, micromamba, and a Python package registry, but not every
  package is mirrored. The code moves to work through the user's personal git
  repository. Unknown: a JDK on the review machine, a Maven mirror. (The private machine
  has Node 25: don't use anything newer than Node 25 offers.)
- Optional packages are therefore possible, but each must be checked as available at
  work before relying on it. The core (viewer, annotations, review state) stays
  dependency-free.
- Structural (AST-level) diffs across the languages above. difftastic or tree-sitter
  tools may not be installable at work (see "Two machines"). Candidates to check against
  the work registries: `web-tree-sitter` with WASM grammars (npm, no native build),
  difftastic or tree-sitter via micromamba, tree-sitter wheels via the Python registry.
  Fallbacks: parsers the build already has (a JDK, Python's `ast`), plain-text heuristics.
  Internet downloads are blocked at work, so parsers must come from the internal
  registries, never from a download at install or run time (as `:TSInstall` or node-gyp
  would do). Neovim at work already uses tree-sitter, so two routes are likely:
  - **headless Neovim as the parser** (`nvim --headless -l script.lua`, using
    `vim.treesitter`), with whatever parsers are installed there: nothing new to
    install, but only the languages Neovim already has;
  - **`web-tree-sitter` with WASM grammars from the npm registry**: needs the grammar
    packages to ship `.wasm` files (to check per language; Groovy is the doubtful one).

## 14. Prior work to reuse or learn from

- **ATF** (`~/Dev/agent-task-framework`, branch `review-documents`): a task board for
  multi-agent work. It is not this project's core, but the review tool may later take a
  plan's task as one source of a review, and runs alongside it in herdr. Reusable:
  - `src/md/`: terminal rendering with no ATF imports.
    - `term.mjs`: display widths, styled segments, wrapping, ANSI.
    - `highlight.mjs`: syntax highlighting via `bat`, or a built-in fallback.
    - `render.mjs`: Markdown rendering and `codeView`, diffview-style diffs (split or
      unified, soft backgrounds, the changed part of a line stronger).
  - `src/review.mjs`:
    - `parsePatch`;
    - `hunkKey`, a stable hunk key: sha256 of the repository, the file and the
      removed/added lines, so a reviewed mark survives a rebase and resets when the hunk
      changes.
  - `src/review-viewer.mjs`: a full-screen viewer with comments anchored to lines,
    threads, per-hunk marks, folding, search and live reload. Good reference, not
    necessarily the code to keep.
  - `docs/review-design.md` and `SPEC.md` §16: the document-first design that was
    rejected (§3), and the reasoning behind it.
- **`~/Dev/review-agents`:** the user's earlier tool for assisted review of agent-written
  branches. Its method is the reference for what the agent investigates:
  - concerns (behaviour, contracts, design, language, tests);
  - evidence-backed findings (kind, risk, requested, claim, consequence, evidence as line
    citations);
  - every hunk covered, `mechanical` and `untraced` findings;
  - a verifier.

  It has Pi agent definitions and the `agent-review` command (Python). It renders only a
  `report.md`; it has no viewer.
- **`~/Dev/ai-review`:** an earlier, simpler attempt: a finding list in quickfix format,
  opened in Neovim, and a fix agent. Not the intent here.

## 15. Several rounds of review, and the merge requests (discussed 2026-12-03)

Not built yet. The design, from a real review at work, with the decisions taken and what
was rejected.

### The problem

A review is not one pass. The merge requests for a topic are opened (several when the
feature spans repositories, one per service), reviewed, usually with changes requested;
the authors apply them, and the change is reviewed again: to verify that each request
was incorporated, and to find new issues. fr knows only one state of the code. Some of
it already carries over: reviewed marks are keyed by the hunk's content (a hunk the
authors did not touch stays reviewed, a changed one comes back), comments follow their
line or turn outdated, the annotations are stamped. What is missing: where one round
ends, what changed since, which requests were met and how, and the discussion in the
merge requests.

### The two cases

| | Reviewing colleagues' merge requests | Reviewing your own agents' work |
|---|---|---|
| The ATF plan | one plan for the review, across all its rounds | the feature's plan |
| Requests go to | the GitLab threads of the merge requests | the implementing agents, as tasks |
| Replies come from | colleagues, in GitLab | the agents, in their reports |
| A round is | new commits on the branches (usually; a rebase and force-push are allowed) | the agents' commits, sometimes uncommitted work |

In the first case, the review plan's coordinator has proved to work well: it knows every
round, it starts fr's updates, and, asked to, it puts fr's comments into the right merge
request and keeps them in sync. In the second, the reviewer reviews what their agents
built before opening the merge requests for colleagues; the coordinator decides how the
comments are tackled (which tasks it opens, several comments in one task or one comment
in several).

### Decisions

- **The agents gather evidence freely; fr's instructions never narrow that.** The review
  plan's coordinator, with subagents, made the reviews this good by using everything it
  could reach: the merge requests' pipelines and their test results (what fails, what
  the pipeline already tests), tests it chose to run locally to prove a finding, the
  discussion in the threads, other repositories. fr's skill and the agent definitions
  say how to write the annotations and where the guardrails are (the code under review
  is not changed; nothing goes to GitLab unconfirmed); they do not list the sources an
  agent may use or the steps it must take, and they say so: any source that settles a
  question is welcome, and the finding says what was run or read (a pipeline's job, a
  test run and its result). The prep skill's first hard rule contradicts this today: it
  forbids builds and test runs, because they write into the worktrees. The rule to keep
  is that the code is not changed and the reviewer's tree is not disturbed: an agent
  runs a build or tests in a copy (a worktree of its own under `$TMPDIR` at the same
  commit, with the uncommitted changes applied), not in the reviewed worktree, where a
  partial test run would also overwrite the coverage report fr shows.
- **fr does not talk to GitLab.** The coordinator is the link, in both cases (GitLab,
  or ATF tasks). fr holds the review and its rounds, and gives the coordinator what it
  needs to keep the two in step reliably: until now it matched comments to notes by
  guessing. Rejected: a GitLab client in fr (a token and an API on the corporate
  machine, and a second case for the own-agents review, for what the coordinator
  already does well).
- **Every thread of the merge requests is in the review**, not only the reviewer's.
  Threads others started matter: the agent's analysis often refers to them ("discussed
  there; decided to keep X"). Each thread sits under its line, as comments do; a thread
  on the merge request as a whole goes in a Discussion section. The agent cites a thread
  as it cites a finding (`#thread:<id>`, resolved by `fr check`, opened in the peek).
  Rejected: only the threads the reviewer started or replied in (it lost exactly that
  context).
- **A thread has an owner: whoever resolves it.** The one who opened it, or someone who
  took it over (a colleague asks the reviewer's opinion on a finding, and the reviewer
  becomes responsible). In GitLab the reviewer usually resolves the threads they opened,
  so a thread resolved by its owner is resolved in fr; one the author resolved on the
  reviewer's thread is "addressed, to verify". What needs the reviewer (the threads they
  own and that are open, those that ask them something, those addressed to verify) is a
  filter over all of them, not the scope.
- **A comment or thread keeps its links** to the other side: GitLab notes, or ATF tasks;
  a list, since the coordinator may put several comments in one task or one in several.
  The coordinator sets them (`fr comment --link`), and replies and states come in
  through fr's CLI (`--reply`, a status); `fr comment --list --json` gives it all,
  rounds included. fr shows each comment's sync state from its links: not on GitLab yet,
  changed since it was posted, on GitLab.
- **Dismissing a finding.** Some findings are not relevant, or there is a deliberate
  choice not to fix them; today they stay through the whole review, and an agent may
  raise them again in the next round. The reviewer dismisses one: *won't fix* (a
  deliberate choice; optionally the thread where it was decided) or *not relevant* (the
  agent was wrong: also recorded as `!` feedback), with a sentence of reason. It is kept
  in the review state, not in the annotation file (the agent rewrites that file; as for
  a deleted explanation). Against its coming back, two layers: the re-review agent is
  given the dismissals with their reasons and raises one again only when the code it
  rests on changed in a way that matters, citing the dismissal; and fr marks a new
  finding with a dismissed finding's id, or citing the same lines with the same kind,
  as "like one you dismissed" and shows it folded, never deletes it (overlapping lines
  are a hint, not proof; matching by wording stays rejected, §13). A won't-fix on a
  finding that has a thread is replied there and the thread resolved (after the
  reviewer confirms, below); without a thread it stays in fr, and can start one when
  the colleagues should know the decision (not by default: most dismissals are noise
  only the reviewer saw). In the own-agents case, a dismissed finding gets no task.
- **Rounds.** `fr round` ends one: per worktree it records the state of the code, under
  a ref of its own (`refs/feature-review/round-<n>`, so a force-push or `gc` loses
  nothing), with uncommitted work captured by `git stash create`; it keeps a copy of the
  round's annotations and dismissals, and comments record the round they were made in.
  The coordinator runs it when it pulls the authors' update, the moment it already
  starts fr's updates.
- **Since round n.** A lens (terminal and web) with only what changed since a round's
  end, each change with its diff against that round's version. Two feature diffs are
  compared file by file (as `git range-diff` compares commits), not the two heads, so a
  rebase onto a newer base does not show the base's changes as new. The marks already
  reset on exactly these hunks.
- **How each issue was resolved.** The re-review agent writes, for every earlier finding
  and every request thread, whether it is resolved, partly, not, or obsolete (the code
  is gone); how it was resolved, in Markdown; and citations to the code that does it
  (a `resolutions` list in the annotation file, keyed by finding id or thread id;
  findings therefore always carry an id, kept across rounds). Its rounds annotate only
  the change since the last round and keep the notes on hunks that did not change. A
  resolved finding moves to "Resolved since round n" with its explanation, rather than
  disappearing. A request shows the agent's resolution under its thread, beside the
  change at its place; the reviewer confirms or reopens: the reviewer resolves. Only the
  resolved state goes to GitLab: reviewers hardly ever write why a thread is resolved,
  so there is no reply draft. Rejected: posting the agent's resolution as the
  reviewer's reply.
- **Nothing goes to GitLab without the reviewer's confirmation:** no comment, edit,
  delete, reply or resolved state. The coordinator lists what it would post, change,
  delete or resolve, per merge request, with each text and place, and posts what the
  reviewer confirms. The reviewer can ask it to post anything at any time, and it may
  suggest posting something; that too is shown and confirmed first. The coordinator's
  instructions must not restrict or confuse this: the model already does it well; they
  only keep what it writes short.

### The coordinator's instructions (to write as `references/rounds.md` in fr's skill)

ATF is not changed: the instructions are fr's. They cover the sync of every thread both
ways, the owner and resolved rules, when to run `fr round` and start the re-review, the
tasks in the own-agents case (the coordinator's decision), and dismissed findings (never
raised again, no task). Posting, as agreed:

> **Posting to GitLab**
>
> Nothing goes to GitLab without the reviewer's confirmation: no comment, edit, delete,
> reply or resolved state. When there is something to sync (new or changed comments in
> fr, threads resolved there), list it first: per merge request, what you would post,
> change, delete or resolve, each with its text and its place. Post only what the
> reviewer confirms; they may confirm all of it, some of it, or change the wording. The
> reviewer can also ask you to post anything at any time, and you may suggest posting
> something; it is still shown and confirmed before it goes out. What you write
> yourself, you write as below, unless the reviewer gives you the words.
>
> - Post the reviewer's comment as written. Do not rephrase, expand, add context, or sum
>   up what it asks: the comment in fr is the message.
> - Without being asked, only the reviewer's comments go out: findings, resolutions and
>   other analysis stay in fr.
> - When you write something yourself (a won't-fix reply from a dismissal's reason): one
>   or two sentences, at most 300 characters; the decision first, then the reason; no
>   greeting, no "I've looked at…", no restating the finding, no closing offer, no
>   thanks. If it does not fit, it is not yours to write: ask the reviewer.
> - Plain text: no headings, lists, bold or emoji unless the reviewer's text has them.
>   Cite code as `File.java:42` or a link to the line; never paste code the reviewer did
>   not.
> - One issue per thread: do not merge comments into one note, nor split one.
> - An edit changes the note it was posted as; never post a corrected copy. A deleted
>   comment deletes its note.
>
> Too long: *"Thanks for the discussion! After reviewing this together, we've decided
> that we won't be changing the retry logic at this point, since the current behaviour
> is consistent with how the other services handle it and changing it would require a
> broader refactoring."* Right: *"Won't fix: matches the retry handling in payment and
> order; changing it means changing all three."*

The concrete limit and the bad and good example carry the rule; an adjective ("concise")
alone is read generously.

### Build order

Each step usable on its own:

1. **Dismissing findings**, with the reasons and the "like one you dismissed" mark:
   useful at once, before there are rounds, and the problem met most often.
   **Built (2026-12-03):** `x` on a finding (fr, the web), `fr dismiss` for the
   coordinator and the agents, a *Dismissed* section in the web; kept in `state.json`
   (`dismissed`: the finding, how, why, the code it cited); a finding matches by its
   content (hidden), or is like one by its id or its kind on overlapping lines (folded);
   not relevant also records feedback; the prep skill reads the dismissals and `fr check`
   warns. Not yet: a dismissal starting a GitLab thread (step 2), the copies per round
   (step 3).
2. **Threads:** all of them, their owner, state, replies and links, the CLI and JSON
   for the coordinator, the sync state shown in fr.
   **Built (2026-12-03):** a thread is a comment with an author, replies, a status (open,
   addressed, resolved), an owner and links (`src/threads.mjs`); one on a merge request as
   a whole has no file. `fr thread --import` takes GitLab's discussions as its API gives
   them (system notes skipped; the reviewer resolving someone's thread takes it over),
   `--link`, `--pending` (what to show the reviewer before posting), `--synced`,
   `--forget`; `fr comment --reply`, `--at <worktree>`. fr and the web: replies, resolve,
   take over, what needs the reviewer, the sync state (once a thread is linked to GitLab).
   `#thread:<id>` links. The coordinator's instructions: `references/rounds.md`.
   **Tried (2026-12-03)** against GitLab CE 18.6 in Docker, with `glab` 1.135: the
   discussions imported as the API gives them (a line, the merge request, one resolved by
   its author), the reviewer's replies, comments and resolves posted, linked, re-imported
   without doubles; a colleague's edit, reply and resolve brought in. Learned: `glab api
   --hostname` takes no host with a port (`GITLAB_HOST` does); a note's URL carries its id
   (`#note_<id>`), which fr keeps for edits and deletes. Still open: the coordinator's map from worktree to merge request (it passes `--repo` and
   `--mr-url` per import).
3. **Rounds:** `fr round`, the refs, the copies of the annotations and dismissals.
   **Built (2026-12-03):** `src/rounds.mjs`. A round's end records, per worktree, a commit
   of the code as fr shows it (from a copy of the index: uncommitted and untracked too,
   nothing touched; fr as its author) under `refs/feature-review/<feature>/round-<n>`, the
   hunk keys it had, a copy of the annotations; comments, threads, replies and dismissals
   carry their round. The dismissals need no copy: they are in the state, with their round.
4. **Since round n:** the lens, terminal and web.
   **Built (2026-12-03):** not a lens of its own but a switch over both (`D`, *Since round
   n*): the hunks whose key the round did not have are open and marked, the rest fold as
   reviewed ones do. A key is the changed lines, so a rebase adds nothing; the diff since
   the round is shown per hunk, in place (`d`, *base · round n* in its head): the parts
   of the round's commit against the working tree that touch the hunk's lines; any round,
   not only the last (as GitLab's versions), and it says when the base moved (then the base's own changes in that file show too).
   Rejected for now: comparing the two feature diffs per file (as `git range-diff`) for
   that diff; the keys already keep the rebase out of what counts as changed.
5. **Resolutions:** the re-review agent's mode (the delta only, a resolution per finding
   and request, dismissals respected), and the requests to check in fr.
   **Built (2026-12-03):** `resolutions` in the annotation file (by finding id or thread
   id; `resolved | partly | not | obsolete`, `how`, `refs`), checked against the round's
   copy of the annotations and the threads; once a round has ended, `fr check` warns about
   a finding of the round before gone without one, a thread from an earlier round neither
   settled nor answered, a finding without an id. The reviewer's verdict (confirmed,
   reopened with a reason) is kept in the state (`verdicts`), keyed by the issue and
   bound to the resolution's content: a new resolution asks again. Confirming the
   resolution of a thread the reviewer owns resolves it, reopening opens it (GitLab gets
   it through `--pending`, confirmed as always); on another's thread, the verdict only.
   Shown: *Resolved since round n* (the findings gone, as the round had them), under a
   finding still listed, under a thread; `R` / `x`, Confirm / Reopen. `fr round --brief`
   gives the re-review its start (the changed hunk ids, the round's findings, the
   dismissals, the threads, the verdicts); `references/rereview.md` is its procedure:
   keep what is on unchanged hunks, review the changed ones, check a resolution in the
   code rather than trust a reply.
6. **The coordinator's instructions** (`references/rounds.md`), and the prep agent's.
   **Built** along the steps above: `rounds.md` (threads, posting, rounds, starting the
   re-review), `rereview.md`, the pointers in `SKILL.md` and the prep agent.

Not tied to the order: the prep skill's hard rule on builds and test runs (in a copy,
not forbidden), and a line in the skill that any source of evidence is welcome
(pipelines, test results, threads, test runs), said as such in the finding.

### The coordinator's first pass (2026-12-04)

The reviewer asked whether the coordinator could act on the findings before they read
them. Decided: it may **propose** dismissals (any review: no code changes; the reviewer
accepts or keeps each, a kept one is not proposed again; `fr dismiss --propose`,
`st.proposals`), and on the reviewer's **own** agents' work (`own = true` in
`feature-review.toml`, set by them; never guessed) also **fix** objective defects in one
pass: a round ended, tasks to the implementing agents, the re-review's resolutions. Design,
naming, scope, contracts and rollout stay the reviewer's. Rejected: the coordinator
dismissing on its own (self-review bias: a wrong dismissal hides a real bug), and
repeated fix rounds before the reviewer (churn, delay; what the re-review finds goes to
the reviewer). A colleague's merge request is never changed: there the pass only
proposes. Instructions: the skill's `references/rounds.md`, *The first pass*.

### Guidelines: the team's rules, and the basic review (2026-12-04)

The reviewer asked whether there is a step like a code-review agent's. There was none as
such: the behaviour step describes what changed, and nothing asked for the defects in
new code. A checklist of defects was considered and rejected: a capable model knows what
a code review looks for, and a list mostly narrows it. Decided: one step in
`behaviour.md` (review every changed line as a code reviewer would; a finding only with a
concrete failure, no style), and the real gap, the **team's own rules**, as guidelines at
four levels: organisation (`~/.config/feature-review/guidelines/`), the coding agents'
(what the agents that wrote the change were told: Pi's `~/.pi/agent/AGENTS.md` and
`APPEND_SYSTEM.md`, Copilot CLI's (`~/.copilot/`), Claude's, Codex's, …, and the `AGENTS.md` above the worktrees, which
Pi loads from every parent directory), repository (what it already has: `AGENTS.md`,
`CONTRIBUTING.md`, ADRs, a module's `AGENTS.md`, …) and feature
(`<dir>/.feature-review/guidelines/`, `guidelines = [...]` in `feature-review.toml`).
fr only finds them (`fr guidelines`); the agents read them. The coordinator writes the
feature's before the prep agent starts, with the coding constraints it gave the
implementing agents in their tasks (fr cannot see those, nor which agent definitions ran); the ask agent adds the reviewer's "for this
feature, …"; the organisation's only on the reviewer's word. A finding resting on one
says so (`found_by: "guideline: …"`); a guideline that contradicts the repository's
practice is reported, not settled by the agent. Later, perhaps: the coordinator
suggesting a rule from repeated dismissals (instructed, not built into fr).

### Other harnesses than Pi (2026-12-07)

The skill and both agent definitions are native in Copilot CLI, opencode and Claude Code
too (colleagues use them). Pi's definitions (`agent/agents`) stay the source; the others
share one header and their files are built from Pi's and committed
(`agent/build-agents.mjs`, `agent/agents-portable`; a test keeps them equal), so
`install.sh` only links and `git pull` updates them. No tool lists there: the names differ
per harness, and a wrong one takes a tool away without a word. The ask key starts them
with `--agent` and passes the first prompt as each takes it; Codex, which has no
definition to start as, gets the instructions before the first question. Found by trying
it: opencode drops an ⏎ 200 ms after a paste (what `atf.sessions.input` does), so fr
sends it a second later.

opencode 2 (2026-12-08): its full interface takes neither `--agent` nor `--model`; its
smaller one, `opencode mini`, does. fr looks in `opencode --help` and starts that one when
it has an agent or a model to pass. Tried and dropped: passing them as configuration
(`OPENCODE_CONFIG_CONTENT`, `--standalone`): the first prompt is submitted before the
configured agent is loaded, so it ran as `build`.

The settings the browser uses (`agent.*`, `feedback.file`) are in atf-web's settings
dialog, declared in `web/workspace.json`. atf-web keeps them in its own config; fr reads
them there too, over its own file, so the browser and the terminal ask the same agent.

### Still open

- How a thread's place maps between GitLab (a position in a merge request's diff, per
  repository) and fr (repository, file, side, line, quote), and what happens when it no
  longer maps (outdated in GitLab, outdated in fr).
- Where the review plan's coordinator keeps the map from worktree to merge request (the
  plan, or a `[mr]` table in `feature-review.toml` that fr can show as links).
- Whether a round can be ended without a coordinator (the reviewer runs `fr round`, or a
  key) and what fr shows when no round was ever ended.
