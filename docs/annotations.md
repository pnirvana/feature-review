# The annotation file (draft, step 2)

Written by the agent on the target machine; read by `fr`. This file defines the format
and the guarantees the tool gives. What to investigate, and how deep, is in the reference
agent: `agent/skill/feature-review/` (SKILL.md and its references).

Status (2026-11-21): **settled** (the answers are at the end). Built: `fr hunks`,
`fr check [--stamp]`, groups in the viewer (the groups lens), ghosts and test notes in
place (under their hunk, in both lenses; a folded hunk, file or group counts them; notes
on no hunk go to "Other notes"), and the overview (`m`): design, names, contracts and
rollout, one tab each, every citation a jump to its code. Step 2 is complete.

## Principles

- **The code stays the centre.** Annotations attach to hunks and lines; nothing is shown
  in place of code, and every hunk stays on screen whatever the agent says.
- **Point at the line.** What is smelly about a changed line is said under that line, in
  the diff (a finding), with a mark in the gutter: the reader looks at the change and is
  made aware of everything about it there, instead of matching a quote in a note to the
  diff. A finding, a test flag or a ghost that cites changed lines is shown that way;
  prose that explains *why* (intent, a group's why, a test's behaviour) stays above.
- **Every claim cites code; the tool extracts it.** No pasted code. A citation that does
  not resolve is an error, not a warning.
- **Prose is Markdown.** Every free-text field (`intent`, `why`, `note`, `behaviour`,
  `asserts`, `responsibility`, `opinion`, `effect`, …) is rendered as Markdown: inline
  code, emphasis, lists, quotes, tables. Code is not pasted: a fenced block longer than
  3 lines makes `fr check` warn, since pasted code can differ from the real code
  unnoticed; cite it instead. A figure the agent draws is fenced as ` ```mermaid `: drawn
  in the browser view, its source in the terminal, never a warning (` ```diagram `, text
  shown as written, from earlier reviews, is not one either).
- **Facts, signals and opinions are labelled apart** (discovery §7): a field is either
  something the tool can check, a signal with its evidence, or an `opinion`.
- **The agent checks its own file**: `fr check` resolves every citation and reports what
  is wrong (like `agent-review validate`); the agent fixes and runs it again.

## Where

`<dir>/.feature-review/annotations.json`, next to the review state. The viewer reloads
it when it changes.

## Citing code

A **ref** points at lines of a file:

```json
{"repo": "shop", "file": "src/main/java/shop/checkout/CheckoutController.java", "lines": "6-12"}
```

- `repo`: a worktree of the feature (its directory name), or for code outside the
  feature (consumers, precedent) `"path": "/abs/path/of/a/checkout"` instead, with an
  optional `"rev"` (default: its HEAD).
- `lines`: `"N"` or `"N-M"`, at most 60 lines.
- `side`: `"new"` (default: the working tree) or `"old"` (the base: removed code).
- `note`: optional, why this citation matters, and how it was found when by text search
  ("found by grep, may be incomplete").

A ref on the change is matched to the hunks it overlaps; the agent never computes hunk
keys. `fr hunks` lists the hunks with short ids (`shop:H3`) and line ranges, so the
agent can cite `{"hunk": "shop:H3"}` too; the tool resolves both forms to the stable
keys when the file is checked.

## Linking to another part of the review

Text that refers to another part of the review links to it, as a Markdown link to an
anchor (the reader sees the link's text; `p` on it shows that part, `⏎` there goes to
it):

```markdown
Retried, it books twice: see [the check-then-act finding](#finding:check-then-act).
```

| anchor | the part | its key |
|---|---|---|
| `#finding:<id>` | a finding | its `id` (give the finding one) |
| `#group:<id>` | a group | its `id` |
| `#design:<type>` | a design entry | its `type` |
| `#name:<name>` | an entry of the names list | its `name` |
| `#contract:<name>` | a contract | its `name` |

A hunk id as `fr hunks` prints it (`shop:H3`) is a link as it stands. `fr check` reports
a link that points nowhere as an error, and warns where text refers to another part in
words only ("see the … finding", "as noted in the … group above"): link it instead.

## The file

```json
{
  "version": 1,
  "intent": "What was asked for, e.g. the issue text, one paragraph.",
  "overview": "How the change works as a whole, for the reviewer to understand before reading code. Markdown; figures welcome.",
  "written": {"by": "review-agent", "at": "2026-11-21T16:00:00Z"},
  "groups": [],
  "findings": [],
  "design": [],
  "names": [],
  "tests": [],
  "ghosts": [],
  "contracts": [],
  "rollout": null,
  "explanations": [],
  "resolutions": []
}
```

The agent writes `written.by` and `written.at`. `fr check --stamp` adds `written.heads`,
`written.changes` and `written.hunks` (never the agent): they let the viewer say "the annotations may be stale" when there are new
commits, when a repository's change differs (uncommitted edits too), or when a cited hunk
id now names a different hunk.

### overview: how it works, as a whole

Markdown, shown under the intent at the top of the review (before any code) and at the
top of the overview's design tab. What the reviewer must understand to read the change
quickly, in the form that fits: an interaction, a structure with its associations and
responsibilities, a data flow, a state machine, a decision table, a timeline, a
before/after table, or prose. Figures are Mermaid, in ` ```mermaid ` fences, changes marked
(`+` new, `−` removed, `~` changed), about a dozen nodes at most. Every element
of a figure names code that exists; cite the code in the text, or in the sections below.
The same goes for a group's `why` and a design entry's `responsibility`: a figure there
explains that group or type.

### groups: the feature slices, in reading order (§6, §10)

```json
{
  "id": "delivery-window",
  "title": "Orders carry a delivery window from checkout to the warehouse",
  "why": "Customers can now choose when their parcel arrives, as point 1 of the intent asks.",
  "requested": "yes",
  "risk": "high",
  "risk_signals": ["public contract", "time zones"],
  "mechanical": null,
  "parts": [
    {"ref": {"repo": "shop", "file": "…/CheckoutRequest.java", "lines": "1-3"}, "role": "interface", "note": "The request now carries the delivery window."},
    {"ref": {"hunk": "shop:H2"}, "role": "implementation"},
    {"ref": {"repo": "warehouse", "file": "…/PickingPlanner.java", "lines": "4-8"}, "role": "implementation"},
    {"ref": {"repo": "warehouse", "file": "…/PickingPlannerSpec.groovy", "lines": "6-14"}, "role": "test"}
  ]
}
```

- Groups in the order to read them: the riskiest first. Parts in the order a request
  travels (across services), interface before implementation, each change next to its
  test.
- `requested`: `yes` | `no` | `unclear`, against `intent`.
- `risk`: `high` | `medium` | `low`. `risk_signals` from the list in §4; the tool adds
  its own (step 3) and never lowers the agent's.
- `mechanical`: a reason ("rename OrderDto to OrderResponse") when the agent claims the
  group changes no behaviour: shown collapsed, marked "claimed, not verified".
- `role`: `interface` | `implementation` | `test` | `config` | `migration` | `infra` |
  `docs`.
- **Coverage:** every hunk should be in exactly one group. The viewer shows hunks in no
  group under "Not grouped" (never hidden), and `fr check` lists them.

### findings: what is smelly about a changed line

```json
{"id": "no-zone-check", "ref": {"repo": "shop", "file": "…/CheckoutController.java", "lines": "7-9", "side": "old"},
 "kind": "deleted-check", "severity": "high", "confidence": "likely",
 "note": "**The shop now accepts orders the warehouse cannot ship.**\n\nThe check that the address is in a delivery zone was removed, and nothing else rejects such an order. This was not requested, and no test covers it."}
```

Shown under the last cited line, in the diff, with the cited lines marked in the gutter.
`severity`: `high` | `medium` | `low`, how bad it is if true. `confidence`: optional,
`confirmed` (seen happening: a test, a compile, a run) | `likely` (the default: the code
shows it) | `unsure` (it depends on what could not be seen); shown beside the kind unless
`likely`. The two are apart: a serious finding that could not be confirmed is `high` and
`unsure`. `hunt`: optional, set by the prep agent when it merges the independent hunt's
findings (`references/hunt.md`): `both` (both passes found it, each on its own) | `added`
(only the hunt found it); shown beside the kind as "found twice" or "found by the hunt".
`id`: optional, letters, digits, `-` `_` `.`, unique among the findings: for links to
this finding from other text (`#finding:<id>`). Give one always, and keep it when the file
is revised: the reviewer's dismissals match a finding by it (below). `also`: optional, more citations of changed lines where the same problem shows (a cause in
one service, its effect in another): each is marked too, with a pointer to the finding.
`found_by`: optional, how it was found, shown beside the badge: an analyser and its
rule (`spotbugs ES_COMPARING_STRINGS_WITH_EQ`), a test run, or a guideline it breaks
(`guideline: payments.md § Amounts`, from `fr guidelines <dir>`).
`kind`: a few words, shown as the badge (`deleted-check`, `money`, `transaction`,
`changed-exception-handling`, `concurrency`, …: the signals of discovery §4, at their
line). `severity`: `high` | `medium` | `low` (low is shown as information). Cite changed
lines (side `old` for removed ones); unchanged code that should have changed is a ghost.

**Dismissed by the reviewer.** The reviewer can dismiss a finding: *won't fix* (a
deliberate choice) or *not relevant* (the agent was wrong), with a reason. The dismissal
is in the review state (`state.json`), never in this file, so the agent's next run cannot
undo it: a finding written again as it was stays hidden; one with the same `id`, or the
same `kind` citing overlapping lines, shows folded as "like one you dismissed". `fr
dismiss <dir> --list --json` gives the agent the dismissals (reason, the finding, the code
it cited then); `fr check` warns about a finding like a dismissed one.

The other entries to check can be dismissed too (`what` in the list: `ghost`, `contract`,
`test`, `name`, `analysis`). They have no id: one is known again by the caller's lines and
the changed file (`because`), or by its `name`, so keep names as they are when you revise
the file. It stays hidden, reworded or not, until its `status`, `compatible` or `flags` say
something worse.

### design: the design delta (§7)

```json
{
  "type": "PickingPlanner", "ref": {…}, "change": "changed", "layer": "domain",
  "responsibility": "Plans picking so a parcel leaves in time for its delivery window.",
  "dependencies_added": [{"to": "CarrierClient", "layer": "infrastructure", "ref": {…}}],
  "signals": [{"kind": "domain-depends-on-infrastructure", "refs": [{…}], "note": "…"}],
  "precedent": [{"ref": {"path": "/…/returns-service", "file": "…", "lines": "…"}, "note": "returns ask the carrier through a port"}],
  "opinion": "Optional, shown as the agent's opinion."
}
```

`change`: `new` | `changed` | `removed`. `layer` (of the type and of each dependency):
`domain` | `application` | `infrastructure` | `interface` | `test` | `config` | `other`.

Signal kinds: `single-implementation`, `pass-through`, `single-variant`,
`single-type-parameter`, `anemic-domain`, `rule-in-two-places`, `primitive-concept`,
`domain-depends-on-infrastructure`, `new-pattern`, `other`.

### names: the names list (§8)

```json
{"name": "slot", "kind": "field", "ref": {…}, "flag": "differs-from-codebase",
 "codebase": [{"name": "deliveryWindow", "ref": {…}}], "note": "the codebase calls this a delivery window"}
```

`kind`: `type` | `method` | `field` | `test` | `config-key` | `event` | `endpoint`.
`flag`: `ok` | `technical` | `differs-from-codebase` | `inconsistent-across-services`.
Terms come from the code (§13: the code is the single source of truth).

### tests: tests as a specification (§9)

```json
{"ref": {…}, "name": "plans picking before the window opens", "behaviour": "An order with a delivery window gets a picking plan.",
 "group": "delivery-window", "gaps": "When picking starts is not checked, so a plan that starts after the window opens passes too.",
 "flags": [{"kind": "name-vs-assertion", "note": "The name says picking is planned before the window opens, but the test only checks that a plan exists."},
           {"kind": "loosened", "refs": [{"repo": "warehouse", "file": "…Spec.groovy", "lines": "11", "side": "old"}]}]}
```

`behaviour`: what the test verifies, as one acceptance criterion in the domain's words,
worked out from its setup, action and assertions, not from its name (shown as
"verifies"). `gaps`: what it does not verify that its name or the requirement needs
(shown as "not verified"); left out when nothing important is missing. `asserts`, from
earlier reviews (the assertions, in words), is still shown.

A flag that cites changed lines (`refs`) is shown in the diff under them; the others stay
with the test's intent, which is shown above the test's code. Cite the test method's lines
in `ref` (not its hunk): the viewer then also marks that method with the test's intent
(cited by its hunk, the viewer looks for the method by the test's `name`, which finds it
only when the name is the one in the code).

Flag kinds: `name-vs-assertion`, `hidden-requirement`, `unclear-name`, `loosened`, `expected-changed-with-code`, `removed`,
`disabled`, `timeout-raised`, `mocks-unit-under-test`, `catch-all`, `snapshot-regenerated`.

### ghosts: what should have changed and did not (§5)

```json
{"ref": {"path": "/…/invoicing", "file": "…/ShipmentListener.java", "lines": "30-41"},
 "because": [{"repo": "warehouse", "file": "…/PickingPlanner.java", "lines": "4"}],
 "why": "This listener calls `plan(order)`, which now also needs a delivery window. The listener was not changed.",
 "status": "broken", "found_by": "grep 'plan(' in all repositories"}
```

`status`: `ok` | `broken` | `unclear`. Shown in the diff under the changed line it
depends on (`because`), as one line naming the caller; ⏎ shows the caller's code. A
ghost whose `because` cites no changed line is shown under "Other notes".

### contracts: producer and consumers side by side (§6)

```json
{"name": "OrderPlaced event", "kind": "event",
 "producer": {"ref": {…}},
 "consumers": [{"ref": {…}, "changed": true, "status": "ok"}, {"ref": {…}, "changed": false, "status": "unclear", "note": "It reads only the address. We could not tell whether it rejects fields it does not know."}],
 "fields": [{"name": "deliveryWindow", "producer": "object, required", "consumer": "absent", "note": "Older consumers ignore the field."}],
 "compatible": "yes"}
```

`kind`: `event` | `http` | `grpc` | `schema` | `db` | `config` | `helm-values` |
`unknown` (the transport is in no checkout: say so rather than guess).
`compatible`: `yes` | `no` | `unclear` (backward compatible while old and new run side
by side).

### rollout (§6)

```json
{"order": ["warehouse", "shop"],
 "why": "Deploy the warehouse first. It must accept the delivery window before the shop starts sending it.",
 "partial": [{"deployed": ["shop"], "not": ["warehouse"], "effect": "The old warehouse rejects every order, because it does not know the new field.", "risk": "high"}],
 "config": [{"ref": {…}, "note": "The cutoff moves from 14:00 to 16:00. It is read in the server's time zone, not the customer's."}]}
```

### explanations: the reviewer's questions, answered

Written while the review runs, not before: the reviewer asks the agent beside fr (the
ask key, `A`), and the agent adds the answers worth keeping. Each entry is the question,
the answer (Markdown, figures welcome) and, when it is about a place, a citation:

```json
{"asked": "q-3f9a1c",
 "question": "Why is the window checked here and not in the warehouse?",
 "ref": {"repo": "shop", "file": "src/main/java/shop/order/DeliveryWindow.java", "lines": "18-24"},
 "answer": "Because the warehouse accepts any window. …"}
```

`asked` is the id fr gave the question when it sent it: fr keeps the questions it sent
in the review state and shows each, marked ASKED, until an entry with its id is here.
A question typed into the agent's pane has no id. An answer citing changed lines is
shown under them in the diff, the question above it, marked EXPLAINED and tinted apart
from the prepared review. An answer to a question asked on an entry of the overview is
shown under that entry instead (fr knows where from the question's id), whatever it cites;
one asked on text in the review (a group's header or why, a part's note, the intent, a
note under a hunk), under that paragraph.
Every answer is in the overview's Questions tab, the general ones only there. `f 5` hides them; space folds one to a single line. The reviewer deletes one with `x`: recorded in the review
state (`deleted`, by `asked`, else by question and answer), not here, so an agent
rewriting this file cannot bring it back. They are kept apart from `findings`: the prepared review stays as it was
verified, and a problem found while answering is raised with the reviewer first.

### resolutions: how each issue of the round before was resolved

Written by a re-review, once a round of review has ended (`fr round`) and the authors
applied their changes (discovery §15): for every finding of the round before and every
thread that asked for a change, whether it is resolved, how, and the code that does it.

```json
{"finding": "seen-in-memory", "state": "resolved",
 "how": "Kept in the `refund_keys` table now; the spec books a second refund with the same key once.",
 "refs": [{"repo": "refund-service", "file": "src/main/java/shop/refund/RefundService.java", "lines": "12-18"}]}
{"thread": "9b4eb4a1", "state": "partly", "how": "Renamed in the service, not in the controller."}
```

`finding`: the id of a finding of an earlier round (`fr round <dir> --brief --json` lists
them; `.feature-review/rounds/<n>/annotations.json` is that round's file), or `thread`:
a thread's id (`fr comment --list --json`); one of the two. `state`: `resolved` |
`partly` | `not` | `obsolete` (the code it was about is gone). `how`: Markdown, short:
what changed and where, or why it is not resolved. `refs`: the code that resolves it,
every place changed for it, only the lines that changed: its page shows their hunks as a
diff since the round, to be reviewed there
(`fr check` warns when a resolved one cites none). `round`: the round it looks back at
(default: the last one ended).

A finding resolved or obsolete leaves `findings` and shows under *Resolved since round
n*, as that round had it, with its resolution; one partly or not resolved stays in
`findings` with its id, and its resolution shows under it. A thread's resolution shows
under the thread. The reviewer confirms or reopens each (`R`, `x`; in the browser,
Confirm and Reopen): kept in the review state (`verdicts`), not here. On a thread the
reviewer owns, confirming resolves it, which goes to GitLab once they confirm that too;
reopening opens it again. A resolution written again differently asks again.

Once a round has ended, `fr check` warns about what the round before left without a word:
a finding of it gone from `findings` with no resolution (dismissed ones excepted), a
thread from an earlier round neither resolved nor answered by a resolution, and a
finding without an id.

## Questions settled (2026-11-21: all four as proposed)

1. **Hunk ids or ranges only?** Allowing `{"hunk": "shop:H3"}` (from `fr hunks`) is
   easier for an agent to get right than line ranges, and is what review-agents does;
   ranges are still needed for unchanged code (ghosts, precedent). Proposal: both.
2. **Staleness.** When the code changes after the annotations were written, line ranges
   drift. Proposal for now: `written.heads` plus a banner; relocating citations by their
   text, as comments do, later if it turns out to matter.
3. **What to build first.** Proposal: `fr hunks`, `fr check`, and groups in the viewer
   (they change the reading order, the core of the step). Then ghosts and tests in place,
   then design, names, contracts and rollout as views of their own.
4. **One file or one per concern?** One file is simpler to check; several agents in
   parallel (as in review-agents) would each want their own. Proposal: one file, merged
   by the agent definition; the tool could accept `annotations/*.json` later.
