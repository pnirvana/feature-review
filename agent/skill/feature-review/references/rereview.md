# A re-review: the round after

The reviewer reviewed the change, the authors (colleagues, or the implementing agents)
applied changes, and the coordinator ended the round (`fr round`) before bringing them
in. Your task: bring the annotations up to date with **what changed since**, and say for
**every finding of the round before and every thread that asked for a change** how it
was resolved. The reviewer reads your resolutions first; they confirm or reopen each.

Everything in `../SKILL.md` holds (the hard rules, the evidence, the risk levels); this
is what is different.

## Start

```sh
fr round <dir> --brief --json
```

- `round`: the round you look back at; `now`: the round under review.
- `changed`: the hunk ids new or changed since that round; `unchanged`: the rest (a
  rebase does not count as a change).
- `findings`: that round's findings, `dismissed` ones marked (the reviewer's decision:
  no resolution needed, and do not raise them again unless their code changed in a way
  that matters: hard rule 11); `annotations`: that round's file, as it was.
- `threads`: the threads from earlier rounds not resolved, with their replies.
- `verdicts`: the reviewer's word on earlier resolutions; `reopened` means "not resolved
  as you said", with their reason.

`fr round <dir> --list` shows when the round ended; in fr, `D` shows only what changed.

Read `fr guidelines <dir>` again: the reviewer or the coordinator may have added a rule
for this feature since. A rule new since the round applies to the changed hunks as
usual; for the unchanged ones, only when the task asks for a pass over it.

## The annotations: keep what still holds, review what changed

Start from the current `annotations.json` (the round's own file, as the agent before
you left it), not from nothing.

- **Unchanged hunks:** keep their groups, findings, tests and notes as they are. Run
  `fr check <dir>`: a citation whose lines moved does not resolve, or cites the wrong
  line; fix it (open the line again). Do not re-investigate them.
- **Changed hunks:** the usual procedure (`../SKILL.md`), for them and for what they
  reach (callers, consumers, tests, contracts). Run the static analysis again
  (`analysis.md`): the round before's reports are older than the code. A new hunk goes in a group; a group whose
  hunks changed gets its `why` and `risk` checked. New findings get new ids.

## Resolutions

For each finding of the round before (not dismissed) and each thread that asked for a
change, one entry in `resolutions` (`references/annotations.md`):

| state | the finding | |
|---|---|---|
| `resolved` | leaves `findings` | cite the code that resolves it (`refs`) |
| `partly` | stays in `findings`, same id; its note says what is left | cite what was done |
| `not` | stays in `findings`, same id | say what you looked at |
| `obsolete` | leaves `findings` | the code it was about is gone: say where it went, if anywhere |

- **Check it, don't trust it.** A reply "done" on the thread, a commit titled "fix X",
  or a test named after it is a lead, not proof: open the code. Resolved means the
  problem is gone, not that something changed nearby. When unsure: `partly`, and say
  what you could not establish.
- **`how`:** one to three sentences for the reviewer: what changed and where, or what is
  still missing. Cite code instead of describing it. Say what you ran, if you ran
  anything (in a copy: hard rule 1); never imply a test passed you did not run.
- **`refs`:** every place that changed for it (the fix, its test, its configuration), each
  the lines that changed, not the whole method or file. The reviewer sees those hunks as a
  diff since the round and reviews them there; a changed hunk no resolution cites is listed
  apart, without an explanation.
- **A thread** that asked for a change: the same, keyed by its id. One that asks
  nothing of the code (a question, a remark): no resolution unless the change answers
  it; `fr check` lists the threads without one, name those in your done message.
- **Reopened by the reviewer** (`verdicts`): they say it is not resolved, and why. Look
  again with their reason in mind; keep the finding (same id) unless the code changed
  since in a way that answers it. Never write the same resolution again.
- Resolutions are for the reviewer, in fr. They are never posted to GitLab (the
  coordinator posts only what the reviewer writes or confirms).

## Finish

`fr check <dir>` until no errors, and every warning fixed or one you can explain (the
warnings name the findings and threads you have not answered). Then `fr check --stamp
<dir>`, and `atf done` with a message: how many resolved, partly, not, obsolete; what
needs the reviewer first (a `not`, a `partly` with risk, a new finding in a changed
hunk); the threads you left without a resolution, and why.
