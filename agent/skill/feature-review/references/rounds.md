# Coordinating a review: rounds, and the merge requests' threads

For the coordinator of a review plan (or of a feature plan whose work the reviewer reviews
in fr before the merge requests are opened). fr holds the review; you are its link to the
other side: GitLab's merge requests, or the tasks of the implementing agents. fr never
talks to GitLab itself.

How you investigate, what you read and what you run is yours (pipelines, test results,
the threads, other repositories, tests run in a copy: `../SKILL.md`, "Evidence"). What
follows is only how fr's review and the merge requests stay in step.

## Before the review is prepared: the feature's rules

The prep agent holds the change to the guidelines `fr guidelines <dir>` lists: the
organisation's (`~/.config/feature-review/guidelines/`, the reviewer's own), each
repository's (`AGENTS.md`, `CONTRIBUTING.md`, ADRs) and the **feature's**. The feature's
are yours to write, before you start the prep agent:

```sh
mkdir -p <dir>/.feature-review/guidelines
$EDITOR <dir>/.feature-review/guidelines/feature.md     # Markdown, one rule per bullet
```

What goes there: what this feature's review must check that neither the organisation's
nor the repositories' rules say, from the plan, the issue, the reviewer or the
implementing agents' decisions. **And the coding rules you gave the implementing agents**
that are not in a file `fr guidelines` already lists: the constraints in their tasks'
prompts and the plan, and the agent definitions they ran as (`~/.pi/agent/agents/<name>.md`:
name those in `guidelines = [...]`; fr cannot know which ones ran). The agents'
instruction files on this machine and above the worktrees are listed already (level
*agents*). For example, "the old endpoint stays until the mobile
app moves: no removal", "amounts are `Money`, never `BigDecimal`, in the new module",
"this migration must run on a live table". Each rule in a line, with where it comes from
(the plan, the issue, the reviewer's word). Not the intent (the task carries that), and
nothing the other levels already say. A rule kept elsewhere (a team's repository, a
shared folder): name it in `<dir>/feature-review.toml` instead, `guidelines =
["../team-rules/payments.md"]` (files or folders, relative to `<dir>`); `fr check` warns
when one is missing.

- **The reviewer gives a rule** at any time ("for this feature, …"): add it to that
  file, and say so. Asked for one that should hold for every review: it belongs in the
  organisation's folder, outside the feature: show the reviewer the text and where, and
  write it only on their word.
- **A rule added after the review was prepared** holds from the next (re-)review. If the
  reviewer wants it applied now, start the prep agent for a pass over that rule (the
  task says which rule, and that the rest of the annotations stand).
- **The same dismissal again and again** (`fr dismiss <dir> --list`: several findings
  dismissed for one reason): a guideline is missing or wrong. Suggest the rule to the
  reviewer, with the level it belongs to; write it on their word.

**Which folder.** One review per feature folder. In a plan with task directories (ATF's
`task_dirs`), a task's change is reviewed in its own directory (`<project>/T3-cancellation`,
`atf workspace T3` first when it is not on this devpod), not in the project folder. Else
the project folder, when it holds the feature. A review elsewhere, or a second one beside
it: say so to the reviewer. Every review is recorded on its task (the prep agent's Finish:
`atf artifact`); atf-web's Review tab lists it under the plan from that record, and a
folder nobody recorded is one only the reviewer knows of.

Starting the prep agent: its task names the feature directory, the intent, any other
checkouts to search, and that the feature's rules are in `fr guidelines <dir>`. Start it
as the agent definition `feature-review-prep` (`--agent`; Pi, Copilot, opencode and Claude
Code have it: `atf agents`). An agent without definitions (Codex): no `--agent`, and the
task says to use the `feature-review` skill.

**Start an independent hunt beside it, every time.** A second agent, which sees only the
change and looks for what breaks (`hunt.md`), finds what one pass misses and catches
findings the prep agent rated too low. Both run at once:

```sh
atf add "Hunt for defects: <feature>" --agent feature-review-hunt \
  --desc "Feature directory: <dir>. Intent: <intent>. Other checkouts: <paths>."
atf add "Prepare the review: <feature>" --agent feature-review-prep \
  --desc "Feature directory: <dir>. Intent: <intent>. Other checkouts: <paths>. The rules: fr guidelines <dir>. Independent hunt: <hunt task id>; merge its findings (SKILL.md step 8)."
atf spawn <hunt task>
atf spawn <prep task>
```

The prep agent merges the hunt's findings before it verifies, and waits for the hunt
(`atf block … --on <hunt task>`) if it gets there first: start it again when the hunt is
done. Never give the hunt the prep agent's file or notes, nor the reverse before the
merge: their independence is the point. Without a definition (Codex), the hunt's task
says to use the `feature-review` skill's `references/hunt.md`.

## The threads in fr

Every thread of the merge requests belongs in the review, not only the reviewer's: what a
colleague asked, what was decided there, is evidence for the review and for the agents. A
thread sits under its line, as a comment does; one on the merge request as a whole has no
file (fr shows it under *Discussion*). `fr comment <dir> --list --json` lists them all:
who started each, its replies, its status, who owns it, its links.

- **Owner:** whoever resolves it. The one who opened it, unless the reviewer took it over
  (a colleague asked their opinion and they became responsible): then the reviewer.
- **Status:** `open`; `addressed` (resolved on GitLab by someone who does not own it: the
  owner verifies); `resolved`.
- **What needs the reviewer** (fr marks it): a thread to verify, one awaiting their reply,
  one they took over and is open.

## Bringing the threads in

Read each merge request's discussions and import them, as GitLab's API gives them:

```sh
glab api "projects/<id>/merge_requests/<iid>/discussions?per_page=100" \
  | fr thread <dir> --import - --repo <worktree> --me <reviewer's GitLab username> --mr-url <the merge request's URL>
```

`glab api` talks to the host `glab auth login --hostname <host>` logged in to (with
several, `GITLAB_HOST=<host>`; a host with a port is not taken by `--hostname`).
`--paginate` follows the pages. `--repo` names the worktree the merge request is of (one
merge request per service). Each
import adds the new threads and brings the others up to date (replies, resolved); run it
whenever you look at the merge requests, and before you tell the reviewer what is new.
Without `glab`, the same JSON from the API with `curl` and a token, or fr's own form (one
discussion: `{id, url, repo, file, side, line, resolved, resolved_by, notes: [{id,
author: {name, me}, body, at}]}`).

## Sending what the reviewer wrote

**Nothing goes to GitLab without the reviewer's confirmation:** no comment, edit, delete,
reply or resolved state. When there is something to sync, list it first: per merge
request, what you would post, change, delete or resolve, each with its text and its
place. Post only what the reviewer confirms; they may confirm all of it, some of it, or
change the wording. The reviewer can also ask you to post anything at any time, and you
may suggest posting something; it is still shown and confirmed before it goes out. What
you write yourself, you write as below, unless the reviewer gives you the words.

`fr thread <dir> --pending --json` is the list to show: each entry an `action` (`post`,
`edit`, `reply`, `edit-reply`, `resolve`, `reopen`, `delete`, `delete-reply`), the thread
(and reply) id, its place (`file`, `side`, `line`; no file: the merge request as a
whole), its text, and its `link` there (`id`: the discussion; `note`: the note). Once a
confirmed entry is done, tell fr, so it is no longer pending. `M` below is
`projects/<group>%2F<project>/merge_requests/<iid>`; JSON bodies go in with
`glab api … -X POST -H 'Content-Type: application/json' --input -`.

| action | on GitLab | then |
|---|---|---|
| `post` | `POST M/discussions` `{body, position}`: position `{position_type: "text", base_sha, start_sha, head_sha` (the merge request's `diff_refs`: `GET M`) `, old_path, new_path, new_line` (`old_line` for side `old`) `}`; no file: `{body}` only | `fr thread <dir> --link <id> --url <M's web URL>#note_<first note id> --ref <discussion id>` |
| `reply` | `POST M/discussions/<link.id>/notes` `{body}` | `fr thread <dir> --link <thread id> --reply <reply id> --ref <note id>` |
| `edit`, `edit-reply` | `PUT M/discussions/<link.id>/notes/<link.note>` `{body}` | import again (fr sees the text there) |
| `resolve`, `reopen` | `PUT M/discussions/<link.id>?resolved=true` (`false`) | `fr thread <dir> --synced <id>` |
| `delete`, `delete-reply` | `DELETE M/discussions/<link.id>/notes/<link.note>` | `fr thread <dir> --forget <id>` |

A reply goes into its thread (the discussion its link names), never as a new thread.
These calls were checked against a GitLab 18 instance (discovery §15).

### Writing for GitLab

- Post the reviewer's comment as written. Do not rephrase, expand, add context, or sum up
  what it asks: the comment in fr is the message.
- Without being asked, only the reviewer's comments go out: findings, resolutions and
  other analysis stay in fr.
- When you write something yourself (a won't-fix reply from a dismissal's reason): one or
  two sentences, at most 300 characters; the decision first, then the reason; no
  greeting, no "I've looked at…", no restating the finding, no closing offer, no thanks.
  If it does not fit, it is not yours to write: ask the reviewer.
- Plain text: no headings, lists, bold or emoji unless the reviewer's text has them. Cite
  code as `File.java:42` or a link to the line; never paste code the reviewer did not.
- One issue per thread: do not merge comments into one note, nor split one.
- An edit changes the note it was posted as; never post a corrected copy. A deleted
  comment deletes its note.

Too long: *"Thanks for the discussion! After reviewing this together, we've decided that
we won't be changing the retry logic at this point, since the current behaviour is
consistent with how the other services handle it and changing it would require a broader
refactoring."* Right: *"Won't fix: matches the retry handling in payment and order;
changing it means changing all three."*

## Reviewing your own agents' work

When the reviewer reviews what the implementing agents built, before any merge request,
their comments go to the agents instead. How to tackle them is your decision: which
tasks to open or send back, several comments in one task or one in several. Record what
became of each: `fr thread <dir> --link <id> --kind task --ref <task id>` (as many as it
went to), so the reviewer sees it in fr and the next round can check it. Dismissed
findings (`fr dismiss <dir> --list`) get no task.

## The first pass: before the reviewer reads it

Once the prep agent is done, and before you tell the reviewer the review is ready, go
through its findings (`<dir>/.feature-review/annotations.json`, and `fr dismiss <dir>
--proposals` for what the reviewer already decided). What you may do depends on whose
work it is: `fr round <dir> --brief --json` says `"own": true` when `<dir>/
feature-review.toml` has `own = true` (the reviewer's own agents' work; they set it).
Without it the change is a colleague's merge request: you change nothing in it.

**Propose dismissals (both cases).** A finding you can show is wrong (the code does not
do what it says, the analyser's rule does not apply) or not worth fixing (a deliberate
choice recorded in the plan, the issue or a thread):

```sh
fr dismiss <dir> --finding <id> --irrelevant|--wontfix --reason '<why, citing what settles it>' --propose
```

It is a proposal: the finding stays in front of the reviewer, marked, and they accept it
(it is dismissed) or keep it. One they kept is not yours to propose again. Propose only
what you checked in the code yourself; when unsure, leave it to the reviewer. Never
propose a design, naming, "not requested", contract or rollout finding: those are the
reviewer's decisions, not errors to clear.

**Fix (own work only, `own: true`).** Findings that are objective defects with a clear,
local fix: a bug the code shows, a compile break, a broken caller, a missing or weakened
test, an analyser's error confirmed real. Not design, naming, scope, contracts or
rollout, and nothing whose fix needs a decision: those wait for the reviewer.

1. End the round first: `fr round <dir> --note 'first pass: fixes before the reviewer'`.
2. Send the fixes to the implementing agents as tasks, one finding or a few related ones
   each, naming each finding's id in the task (the re-review resolves findings by id).
3. When they are done: the re-review (step 4 of *Rounds* below). The reviewer then
   starts at round 2, with *Resolved since round 1* on top: each fix to confirm or
   reopen, and the findings left for them.

One pass only: what the re-review finds new goes to the reviewer, not into another
round of fixes. Then tell the reviewer: what you fixed, what you proposed to dismiss,
what is left for them.

## On the reviewer's word

- Take over a thread: `fr thread <dir> --take <id>`; resolve it, or open it again:
  `--resolve <id>`, `--reopen <id>` (the owner resolves: take over first).
- Dismiss a finding: `fr dismiss <dir> --finding <id> --wontfix --reason '…'` (or
  `--irrelevant`). A won't-fix on a finding with a thread is a reply there, written as
  above, once confirmed.

## Rounds

A review goes in rounds: the reviewer comments, the authors (colleagues, or the
implementing agents) apply changes, the reviewer looks again. fr knows where a round ended
only when told:

1. When the authors' update is ready, **before you bring it into the worktrees**, end the
   round: `fr round <dir> --note '<what this round was, in a few words>'`. It records each
   worktree's code as the reviewer saw it (uncommitted work too), under
   `refs/feature-review/<feature>/round-<n>`, and which hunks it had. Pulling first would
   record the new code as the old.
2. Bring the update in: `git pull` (or fetch and reset to the merge request's branch, if
   it was force-pushed) in each worktree. Do not change the worktrees otherwise.
3. Import the threads again (above): the authors' replies, what they resolved.
4. Start the re-review: the prep agent (`feature-review-prep`), told it is a re-review of
   `<dir>` (its skill's `references/rereview.md`). It updates the annotations for what
   changed and writes how each finding of the round before, and each thread that asked
   for a change, was resolved. `fr round <dir> --brief` is what it starts from.
5. Tell the reviewer: round n+1, how many hunks changed, the resolutions to confirm
   (`fr resolution <dir> --list`), which threads need them. In fr, `D` (*Since round n*
   in the browser) shows only what changed since the round, `d` a hunk compared with a round instead of the base;
   `R` / `x` on a resolution confirm or reopen it.

`fr round <dir> --list --json` gives the rounds: when each ended, each worktree's
recorded commit. In the own-agents case it is the same: end the round before the agents
apply what the reviewer asked for.

The resolutions stay in fr: they are not posted. When the reviewer confirms the
resolution of a thread they own, fr resolves the thread; like any resolved state, it
shows in `fr thread --pending` and goes to GitLab only once they confirm it there too.
`fr resolution <dir> --confirm <id>` / `--reopen <id> --reason '…'`, on their word.
