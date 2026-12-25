# Writing it into fr's file

The concern files say what to find. This one says how to write it so the reviewer
understands it on the first read, and where each piece goes in `annotations.json`: a
finding under its line, the reason for a group above its code, the rest in the overview
(`m`).

## Write so it is understood on the first read

Your reader is a developer who knows the codebase but not this change, and who did not
follow your investigation. They read between other work, often in their second language.
Every sentence they have to read twice, or ask you about, costs more than the minute you
saved by compressing it. Write the way you would explain it to a colleague at their desk.

- **The title says what can now go wrong, or what changes, for the system or its users.**
  A full sentence in plain words: "A refund can be paid twice if a retry arrives while the
  first attempt is still running." Not the code pattern ("Check-then-act on `seen`"), not
  a topic ("Idempotency").
- **The scenario first, then the cause, then the evidence.** When it happens and what
  happens; then which code makes it so; then the test or run that shows it, or that no
  test covers it; last, what to ask or decide, when there is something.
- **One idea per sentence, in full sentences.** Short ones, mostly under 25 words. No
  chains held together by colons and semicolons, no fragments ("Not requested; no test;"),
  no "Given X:" openings, no "before: …; now: …" on one line. Say "Before this change, …"
  and "Now, …" as two sentences.
- **Name code in backticks, and say what it is the first time**: "`seen`, the set of keys
  already booked". A reader who has not opened the file does not know what `seen` is.
- **Your process stays out of the text.** Not "traced", "not traced", "checkout", "seeds",
  "the base", "fr verified as mechanical", "found by grep" in a sentence. Say what it means
  for the reader: "We could not find where `seen` is declared in any repository we
  searched." How you found it goes in `found_by`.
- **Keep what you know apart from what you suppose.** "We could not see what the ledger
  does with a negative amount." Then "If it is an in-memory set, …" for each case that
  matters.
- **Short labels are readable on their own**: a part's note, a flag, a consumer's note, a
  rollout effect. "Nothing uses it." rather than "referenced nowhere". "If only the gateway
  is deployed, the old refund-service rejects every refund." rather than "rejected:
  unknown field".
- **Check each note before you write it**: would a colleague who has not seen your notes
  understand it at once? If a sentence needs your investigation to make sense, rewrite it.

Before and after, from real notes:

| written | plainly |
|---|---|
| Given `amount <= 0`: before, `refund` threw `IllegalArgumentException("amount")`; now it calls `client.refund` with it. Not requested; no test in the gateway (it has none). | Before this change, the gateway threw an error when `amount <= 0`. Now it passes the amount on to refund-service, which does not check it either. This was not requested, and the gateway has no tests. |
| Requested behaviour, done non-atomically. | refund-service checks the key, books the refund, and only then records the key. Nothing stops a second request from running the same steps at the same time. |
| `seen` is declared in no file of refund-service nor in the remotes' seeds (as `ledger` was not, at the base), so its type, scope and lifetime are unknown. | `seen` is used but not declared anywhere in refund-service or in the other repositories we searched. So we cannot tell whether the keys survive a restart or are shared between replicas. |
| fr verified the rename as mechanical by content, which is true and is the problem. | fr marked this rename as safe because the file's contents did not change. That is the problem: the class name should have changed too. |
| additive in shape; behavioural: a missing key's handling depends on `seen` | Adding the field will not break the call itself. What happens to a refund without a key depends on what `seen` is. |

## A finding

```json
{"ref": {"repo": "order-service", "file": "src/main/java/shop/order/OrderEventPublisher.java", "lines": "68-74"},
 "kind": "error-handling", "severity": "high",
 "note": "**An order can be saved without its `OrderCreated` event.**\n\nIf the broker is down when an order is created, the event cannot be published. Before this change, that failure rolled back the order. Now the publisher retries 3 times, logs the failure and lets the order be saved anyway. Nothing downstream learns about the order.\n\nThis was not requested, and no test covers the failure. The other publishers in this service still fail the order."}
```

- `note`: a **bold title**, a full sentence that says what can now go wrong (above), then
  a short paragraph on when it happens and what the code does, before and after this
  change. Then whether it was requested, and the test that shows it or that no test
  covers it. Last, what to ask or decide, when there is something. Blank lines between
  the parts; a numbered list for steps that happen in order.
- `ref`: the changed lines that make the difference (`"side": "old"` for removed lines).
  A pure rename has no changed line inside the body: cite the declaration line. One
  finding cites one range; context, precedent and callers go in their own sections
  (`design`, `ghosts`), where they are cited and shown.
- `kind`: a few words, the badge: `concurrency`, `transaction`, `deleted-check`,
  `error-handling`, `money`, `security`, `untested`, `not-reused`, `design-decision`,
  `name-vs-behaviour`, `not-traced`, `build-break`, `not-requested`, `configuration`, …
  Use these spellings when they fit, so the same thing has the same badge everywhere.
- `severity` and `confidence`: SKILL.md, "Risk levels". How bad it is if true, and how
  sure you are, apart: a serious finding you could not confirm is `high` and `unsure`.
- `also`: other changed lines where the same problem shows, as citations (a cause in one
  service, its effect in another: a field made optional, and the consumer that now reads
  it without a null check; a code change and the configuration line it relies on). Each is marked in the diff with a pointer to this finding. One finding, not
  two that mention each other.

## A group

- `why`: what the group achieves and which part of the intent asks for it, in two or
  three sentences. Not a walk through the code: the parts and the diff show that.
- A figure, after the sentences, when one explains the slice (`understanding.md`).
- `requested`, `risk` (what the group does, not its worst finding: SKILL.md),
  `risk_signals` (which raised the level: "not requested",
  "no test", "departs from precedent", and the topic: "money", "public contract", …).
- `parts`: every hunk of the group, in reading order, each with a `role`:
  `{"ref": {"hunk": "gateway:H3"}, "role": "interface"}` or
  `{"ref": {"repo": "…", "file": "…", "lines": "4-8"}, "role": "implementation", "note": "…"}`.
  Roles: `interface` | `implementation` | `test` | `config` | `migration` | `infra` |
  `docs`.
- `mechanical`: the reason, for a group that changes no behaviour.

**One hunk, two concerns** (a requested change and an unrequested one in the same
hunk): cite the hunk's line ranges, not the hunk id, and put each range in the group it
belongs to. A new-side range covers the removed lines inside it too; cite the old side
only for a hunk that removes lines and adds none. Every hunk must be covered, by one group or by ranges in several. `fr check`
then warns that the hunk is in several groups: expected here, and the viewer shows it in
each, marked "also in".

## What has no field

- **Checked, nothing found** (no contract touched, no callers, no consumers found in
  these repositories): say it in your final message, which the coordinator passes on.
  An empty section means only that nothing was found.
- **Figures**: drawn in ` ```mermaid ` fences, in `overview`, a group's `why` or a
  design entry (`understanding.md`). In a finding's note, a short numbered path is
  usually clearer than a figure.
- **What you could not trace**: a `not-traced` finding at the dependent line, or a ghost
  with `status: "unclear"` when there is a caller to cite. Repeat the list in your final
  message.
