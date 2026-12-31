# Language, and tests as requirements

This team works domain-driven. Names carry the domain language, and tests should read as
requirements. There is no glossary: the existing domain code of this service is the
reference. Writes: `names`, `tests`, and findings for names that lie about behaviour.

## Names

1. Collect the new and renamed names in added lines of domain, application and API code:
   types, methods, fields, parameters, constants, config keys, events, endpoints, test
   names. Local variables only where they carry a domain concept.
2. For each, check:
   - **A second name for an existing concept**: search the domain packages for a type or
     term with the same meaning or shape; cite it in `codebase`. Flag
     `differs-from-codebase`.
   - **Technical filler in domain code**: Manager, Helper, Util, Data, Info, Processor,
     Handler without a domain meaning; `flag`, `temp`, `data`, `check`, `process`,
     `list`. Flag `technical`.
   - **Sibling conventions**: how neighbouring methods, classes and tests are named. Cite
     a sibling when the new name breaks the pattern (`differs-from-codebase`).
   - **Inconsistent verbs** for the same action (create, place, submit, register), and
     the same concept named differently in two services (`inconsistent-across-services`).
   - **Name versus behaviour**: the code does more than, or other than, the name says (a
     `validate` that mutates, a `publish` that also retries and suppresses failures, a
     getter with side effects). That is a finding (`kind: "name-vs-behaviour"`) at the
     declaration, since it misleads every reader of the call sites.
   - **Terms from another bounded context** leaking in.
3. Word it as an inconsistency with evidence. You cannot know which of two competing
   names is right; say that there are two, and where.
4. The names that pass: one `names` entry each with `flag: "ok"` and no note, for new
   types, public methods and config keys only. The reviewer sees the check was complete.

## Tests

A test's entry tells the reviewer **what the test verifies, in the language of the
domain**, so they can read the tests as acceptance criteria without reading their code.
Repeating the test's name adds nothing, and neither does listing its assertions: the
reviewer can read both. Your part is the step between: what the setup, the action and
the assertions mean for the domain.

1. Every new or changed test is a `tests` entry, with its name as written. Cite the
   test method's own lines in `ref` (`"lines": "6-13"`, from its declaration to its
   end), not its hunk: fr shows the intent over that method, where the reviewer reads
   it. Cite the hunk only for a test that has no method of its own (a data file, a
   snapshot).
2. **Work out what it verifies from its code, not from its name.** Read the setup (which
   order, customer, amount or state it builds), the action (what it does to them) and
   each assertion (what it checks afterwards). For each assertion, ask which business
   fact it stands for, and how much of that fact it really pins down:
   - `assertNotNull(plan)`: the fact is "the order gets a picking plan"; it pins down
     nothing about the plan;
   - `assertEquals(1, plan.getSteps().size())`: "the plan has one picking step"; pinned
     down;
   - `verify(carrier).book(any(), any())`: "the order's parcel is booked with a
     carrier"; but which parcel and which carrier are not checked;
   - `thrown(Exception)`: "the order is refused"; but any exception passes, a bug's too.
3. Write `behaviour` as one acceptance criterion, as a product owner would state it: the
   business fact, "Given …, when …, then …" or one plain sentence. Write it from step
   2's facts, even when the name says something else. **The weakness of an assertion
   never goes into `behaviour`**: no "some", "any", "whichever", "somehow", "gets a …
   back", "is called", "is not null". Those are the code read aloud. "Applying a coupon
   records some use of some coupon" is wrong; "Applying a coupon marks it as used", with
   the gap below, is right. When an assertion pins down no business fact at all (only
   "not null", "no exception"), say the fact the setup and action are about, and say in
   `gaps` that it is not checked.
4. Write `gaps`: what the test does not verify that its name, or the requirement it
   stands for, needs, and how loosely it checks what it does. In domain terms: "It does
   not check when picking starts, so a plan that starts after the window opens passes
   too." "It does not check which coupon is marked, nor for which customer." Leave
   `gaps` out when nothing important is missing.
5. **Check that the test verifies what its name says.** Put what it verifies (step 3)
   beside what its name promises. This is the most important check of a test: a test
   named "plans picking before the window opens" that never checks when picking starts
   makes the reviewer, and the next developer, believe the requirement is covered. Where the name promises
   more than the test verifies, or something else, a flag `name-vs-assertion`, its note
   saying both: "The name says …, but the test only checks …".
6. **Check the other way: does the test verify more than its name says?** Go through
   its assertions one by one, a mock's `verify(…)` and a checked side effect (a record
   saved, a message sent, a state changed) included, and point each to the words of the
   name it belongs to. An assertion with no home in the name is a hidden requirement: a
   flag `hidden-requirement`, citing that assertion's line in `refs`, its note saying
   what is required and that the name does not say it: "Also requires that planning
   reserves the stock; the name only says a plan is made." It matters for two reasons:
   - nobody reading the test names learns that the requirement exists, and whoever
     changes that behaviour later finds a test failing for a reason its name does not
     give, and tends to delete the assertion;
   - the hidden requirement may be the bug itself, pinned in place by the test: a side
     effect that should not happen there (a coupon used up when only the total is
     computed). Then say so, and link the finding.
   One assertion that only sets up what the name is about (the plan exists before its
   steps are checked) needs no flag.
7. Does the name state a requirement at all (a subject, a condition, an expected
   outcome)? `testValidate2` and "should work" do not: a flag `unclear-name`, its note
   saying what the test verifies in a name's words.
8. The other flags: `loosened`, `expected-changed-with-code` (did the requirement
   change, or was the test made to pass?), `removed`, `disabled`, `timeout-raised`,
   `mocks-unit-under-test`, `catch-all`, `snapshot-regenerated`. Cite the changed test
   lines in a flag's `refs`, so it shows in the diff under them.
9. Structure: a visible arrange / act / assert (given / when / then) split, one
   behaviour per test, the action not hidden inside the assertion. Say where not.
10. Read the test names of a test class top to bottom as a specification. Which
   behaviour changes (your behaviour findings) have no sentence in it? Each is a finding
   (`kind: "untested"`) at the changed line.

| the test | not helpful | what it verifies (`behaviour`) and leaves open (`gaps`) |
|---|---|---|
| builds an order with one item, plans it, asserts the plan is not null and has one step | "Asserts that the plan is not null and has 1 step." | An order with one item gets a picking plan with a single picking step. |
| plans an order, `verify(carrier).book(any(), any())` | "Verifies that `carrier.book` is called." | A planned order's parcel is booked with a carrier. *Gaps:* it does not check which parcel, nor for which delivery window. |
| `plansPickingBeforeTheWindowOpens`: plans an order with a window, asserts the plan exists | "Plans picking before the window opens." (the name again) | An order with a delivery window gets a picking plan. *Gaps:* when picking starts is not checked, so a plan that starts too late passes too. Flag `name-vs-assertion`. |
| `plansAnOrderWithOneItem`: asserts the plan has one step, and `verify(stock).reserve("A", 1)` | "Plans an order with one item." | An order with one item gets a single picking step, and its item is reserved in stock. Flag `hidden-requirement` on the `verify` line: the name does not say that planning reserves stock. |
| an order without a window, `thrown(Exception)` | "Expects an exception." | An order without a delivery window is not planned. *Gaps:* any exception passes, including a `NullPointerException` from a bug. Flag `catch-all`. |

fr detects many weakened assertions by pattern and shows them already; your part is the
meaning. Keep it short: at most about eight findings and flags that need attention. If
there are more, report the most serious individually and the rest by pattern, once.
