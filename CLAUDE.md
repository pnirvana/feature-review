# Feature review

A tool that helps a human review a large, agent-written change faster, without missing
what matters. A change is one feature across several microservices, laid out as a parent
directory with one git worktree per service (a single repository: the same layout, one
worktree). The changes are at the centre, as in a diff view; an agent's annotations
(groups, risk, design, naming, test intent, consumers, rollout) are attached to them.

**Read `docs/discovery.md` first.** It holds the problem, the decisions, the rejected
approaches and the open questions (§13a; §13 records what is decided). The first
version (§12) is built step by step; step 1, the viewer (`fr`, see README.md), is done.
Step 2, the annotation file (`docs/annotations.md`), is built: `fr hunks`, `fr check`,
the groups lens, ghosts and test intents in place, the overview (`m`). Step 3, the cheap
objective signals (`src/signals.mjs`, `src/asserts.mjs`, `src/coverage.mjs`), is
built: verified mechanical changes, tests paired with code, assertion heuristics, JaCoCo
coverage of the changed lines. Step 4, the feedback key (`!`, `fr feedback`,
`src/feedback.mjs`), is built: the first version is complete. Step 5, asking the agent
while reviewing (`A`, `src/agent.mjs`, `explanations`), is built. Findings sit in the diff under their line
(`src/inline.mjs`, discovery §12). The review in atf-web, as a workspace (`web/`,
`src/model.mjs`): `docs/web.md`, steps 1 to 3 built (asking needs ATF's workspace sessions). Next: several rounds of review and
the merge requests' threads (discovery §15): dismissing findings (`fr dismiss`, `x`) and
the threads (`fr thread`, `src/threads.mjs`), rounds (`fr round`, `D`,
`src/rounds.mjs`) and resolutions (`fr resolution`, `src/resolutions.mjs`, the
re-review: `agent/skill/feature-review/references/rereview.md`) are built.

`npm test` runs the tests; `node test/fixture.mjs <dir>` builds a sample feature.

## Context

- The user reviews Java/Spring/DDD services built with Maven, but the stack is
  polyglot: Groovy/Spock tests, Python, Ansible, Helm, Kubernetes and more. Agents run
  with Pi on a devpod, inside herdr. This project defines the method and the annotation
  format, and ships a reference agent that prepares a review (`agent/`: a portable
  skill plus agent definitions (Pi's are the source; `agent/build-agents.mjs` builds the other harnesses'), linked by `install.sh`: `feature-review-prep` prepares the
  review, `feature-review-hunt` hunts for defects beside it, independently, and the prep
  agent merges its findings, `feature-review-ask` answers the reviewer's questions beside fr). The ATF coordinator starts
  it once the implementing agents are done; it is not the agent that made the change.
  It is adapted on the target machine as needed.
- **Two machines:** this one (private) is for development; the tool is used on a
  corporate machine where installing tools may not be allowed. Depend only on git and
  Node; every other tool is optional, and a missing one costs a signal, never a failure.
- The tool will be judged by daily use on real changes, so every step must be usable on
  its own and cheap to change.
- **ATF** (`~/Dev/agent-task-framework`) is the user's task board for multi-agent work.
  It is related but **not this project's core**: don't modify it from here. Its
  `src/md/` (terminal rendering, diffview-style code views) and parts of
  `src/review.mjs` (patch parsing, stable hunk keys) can be copied or reused;
  `docs/discovery.md` §14 lists what is there. ATF may later be one source of a review.
- `~/Dev/review-agents` is the user's earlier review-agent tool: the reference for what
  an agent investigates and how it cites evidence.

## Working with the user

- Commit only when asked, on a branch, never on the default branch; never push.
- Ask before deleting anything.
- `cd` is zoxide in the user's shell: use `builtin cd` or absolute paths.
- Give an opinion and counter-arguments when you disagree; the user asks for them.
