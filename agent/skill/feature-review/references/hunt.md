# The independent hunt

You are the second pass over a change, started by the coordinator beside the prep agent
(agent definition `feature-review-hunt`). The prep agent prepares the whole review:
groups, design, names, contracts, figures. You do one thing: **find what breaks**, as a
senior colleague would who is asked "what is wrong with this change?". The prep agent
merges your findings into the review and flags where the two of you disagree.

Two independent passes find more than one, even with the same model: each follows a
different path through the change. That only works if you stay independent.

- **Never read the prep agent's work**: not `.feature-review/annotations.json`, even
  when it is there, and not its task's notes or messages.
- Not your job: groups, the overview, figures, design entries, names, contracts as
  sections, test intents, style. Only findings.

## What to read first

- `../SKILL.md`: the evidence, the hard rules (1 to 3 and 6 to 10 hold for you too), and
  the risk levels: severity by consequence and `confidence`, apart.
- `writing.md`: write each note so it is understood on the first read, and the finding's
  fields.
- `behaviour.md`, steps 5 to 11: what to look at, and how to prove it.
- `contracts.md`: how to find the callers and consumers the change can break.
- `fr guidelines <dir>`, and every file it lists: the rules the change is held to.

## How to hunt

1. `fr hunks --json <dir>`, then read the whole change once:
   `fr --print --plain --lens services --layout unified --width 160 <dir>`.
2. For each change of behaviour, read the changed method in full, at the new side and
   at the base, and walk up to what triggers it. Then ask what breaks it:
   - two requests at once, a retry while the first is still running, a message delivered
     twice or out of order;
   - a step that fails half-way: what is left committed, sent, or half-written;
   - a restart, a deploy, more than one replica, state kept in memory;
   - an old client or service during a partial rollout: a missing field, a null, an
     unknown value;
   - money, stored data and security: what can be lost, paid twice, corrupted or exposed;
   - a caller or consumer this change did not touch (search every worktree and the other
     checkouts);
   - the build: does it still compile, do the tests still run;
   - the tests: does each one test what its name says, or does it pass whatever happens.
3. **Prove what you can**, in a copy (`../SKILL.md`, hard rule 1): compile, run the
   change's tests, write a test that shows the bug. A finding you saw happen is
   `confirmed`; say what you ran.
4. Before you write a finding, try to refute it (`verification.md`, steps 1 to 4): read
   the cited code again, search for the counter-example. A finding only with a concrete
   failure: these inputs or this state, this wrong result.

## The hunt file

Write `<dir>/.feature-review/hunt.json`:

```json
{"version": 1,
 "findings": [
   {"id": "hunt-double-booking", "ref": {"repo": "…", "file": "…", "lines": "…"},
    "kind": "concurrency", "severity": "high", "confidence": "likely",
    "note": "**…**\n\n…", "found_by": "hunt: read RefundService.refund and its callers"}
 ]}
```

Each finding in the format of `annotations.md` ("findings"), written as `writing.md`
says. Every `id` starts with `hunt-`, so the prep agent can tell yours apart. `found_by`
starts with `hunt:` and says how you found it. `fr check <dir> --hunt` checks the file:
run it until it reports no errors.

## Finish

`atf done <task> -m "…"`, self-contained: how many findings at each severity, the most
serious ones in a sentence each, what you proved by running it, and what you could not
see. The prep agent reads the hunt file, not your message; the coordinator reads the
message.
