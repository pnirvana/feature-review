# Verification

Last, with a deliberate change of stance: you now try to refute what you wrote. Assume
nothing in the file is true until you have seen it in the code again.

For every finding, test flag, ghost, contract and figure:

1. Open each cited range again and read the code around it yourself, at the side it
   cites (the base for `"side": "old"`).
2. Ask: does the code really do what the note says? Is the before/after right at the
   base and the new side? Is the cited precedent comparable? Is a "mechanical" group
   really behaviour-preserving (renames complete, the file name still matching the public
   class)? Is the severity defensible, neither inflated nor played down? Is the
   confidence right?
   For a figure: does every element exist, is every arrow a real call or association,
   is what is marked new, removed or changed really so, and does it follow the syntax
   rules in `understanding.md` (a figure that does not parse is shown as its source)?
3. For "no test", "not reused" and "no caller" claims, search for the counter-example.
   For each test entry: open the test again and check that `behaviour` says what its
   setup, action and assertions verify, not what its name says; and that every test
   whose name promises more than that has its `name-vs-assertion` flag. Then the other
   way: list its assertions, side effects checked on a mock included, and check that
   each one the name does not cover has its `hidden-requirement` flag.
4. Then act on what you saw:
   - it holds: keep it;
   - it is false, or the cited lines do not show it: remove it;
   - it is overstated: lower it, and correct the note;
   - it cannot be decided from the code: keep it only if the reviewer needs to know,
     reworded as what is unknown (`not-traced`, or `unclear`).
5. Read each note once more as the reviewer would, who has not seen your investigation
   (`writing.md`, "Write so it is understood on the first read"). Rewrite any sentence
   they would have to read twice: a title that names a code pattern instead of what can
   go wrong, a chain of colons and semicolons, a fragment, a word from your process.
6. Look for what is missing: read the diff once more, hunk by hunk, for a risky change no
   finding mentions. Add it, then verify it like the others.
7. Check the levels against each other, and each against the four questions in SKILL.md
   ("Risk levels"): who is affected, how bad, how likely, would anyone notice. Raise a
   finding you rated down because you could not see something: that lowers its
   confidence, not its severity. Lower one that is `high` only because it was not
   requested or has no test. Then check each `confidence`: `confirmed` only for what you
   ran and saw, `unsure` wherever the note says "if".

Your final message reports the verification: how many items you kept, lowered and
removed, and what you added in step 6.

Running as two agents (a verifier that sees only the file and the code) is stronger:
the writer's reasoning cannot carry over. A single agent gets part of the way by doing
this pass last, as a separate step, without rereading its own notes on why.
