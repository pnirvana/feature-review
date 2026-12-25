# Behaviour

Goal: the reviewer learns what the system now does differently, without parsing the
code. Writes: `findings` (at the changed lines), and the `requested` and `risk` of
`groups`.

1. For each hunk that is not mechanical, read the changed method **in full**, at the
   new side and at the base (`git -C <worktree> show <base>:<file>`), not only the hunk.
2. Walk up to what triggers it: a controller endpoint, a message listener, a scheduled
   job, a startup hook. Search for callers across all worktrees and the other
   checkouts; name the entry point in the finding. Callers found by text search: say so.
3. Describe each change as the situation it happens in, what happened before, and what
   happens now, in plain sentences (`writing.md`): "If the broker is down when an order
   is created, … Before this change, … Now, …". One finding per observable change, not
   per file, at the line that makes the difference.
4. Compare with the intent. An unrequested behaviour change is the most important thing
   you can find: say "not requested" in the finding's note, and give its group
   `requested: "no"` (see "one hunk, two concerns" in `writing.md`).
5. Look specifically at changes to:
   - transactions, and what happens when a step fails half-way;
   - error handling: swallowed exceptions, narrower or wider catches, defaults returned
     instead of errors;
   - retries, timeouts, idempotency;
   - concurrency: check-then-act, shared state, ordering;
   - security configuration and authorisation checks, validation;
   - persistence and queries; caching;
   - null and empty handling, default values, feature flags;
   - state kept in memory that must be shared (per instance, lost on restart).
6. **Review the new code as a code reviewer would.** Beyond what changed against the
   base: read every changed line for defects, as you would in any code review (wrong
   conditions, the wrong variable, a null or an exception a caller reaches, a leak, a
   query that grows with the data, an unsafe input, and whatever else you know to look
   for), and for breaches of the guidelines (`../SKILL.md`, hard rule 10). A finding only
   with a concrete failure: these inputs or this state, this wrong result. No style: the
   build's checks and the CI's analysis judge that.
7. Find the test that demonstrates each change, and name it in the finding (by its
   name; its lines are cited in `tests`). None: say that no test covers it, and raise
   the risk (`../SKILL.md`, "Risk levels").
8. Prove what you can by running it, in a copy (`../SKILL.md`, hard rule 1), never in
   the worktrees: a test that shows the bug, the change's own tests, a compile that
   confirms a break. The merge requests' pipelines count too: a failing job, a test the
   pipeline runs or skips. Say exactly what you ran or read and what you saw; never
   imply you ran something you did not.
9. Changed or deleted tests: a weakened assertion, a removed test or a test switched off
   is a behaviour change, at least medium (`language.md` says how to describe the test).
10. Hunks that change no behaviour (renames, moves, formatting, imports) need no finding;
   the group's `mechanical` says why. **Check a rename is complete before calling it
   mechanical**: every reference renamed, and in Java a public class still matching its
   file name. fr verifies some renames itself, by content only; a hunk fr calls
   mechanical can still deserve a finding.
11. **Before calling a build break**, look at the base: a mismatch that was already there
   (a class not matching its file at the base too) is not this change's break; mention it
   only if the change makes it worse.

Where the order of steps or the failure path changed, show only the path that changed,
before and after: a short numbered list in the finding's note, or, when it spans
services or explains a whole group, a figure (`understanding.md`).
