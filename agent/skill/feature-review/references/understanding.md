# Understanding first

Goal: the reviewer understands how the change works before reading a line of it, and
reads the code to check that it does what they now expect. This is where you save them
the most time on a large change, and where you are least constrained: choose whatever
explains best. Writes: `overview` (the change as a whole), and figures in a group's `why`
or a type's `responsibility` (that group or type).

## Ask the question, then pick the form

For the change as a whole, and again for each group: **what must the reviewer understand
to read this quickly?** Answer that question; don't fill a template. Common answers, as
examples, not a menu:

| the reviewer needs to see | a form that shows it |
|---|---|
| who calls whom, in what order, and what changed in that path | an interaction (sequence) |
| the types, what each is responsible for, how they are associated | a structure: boxes with responsibilities, associations with their kind (has, uses, creates, implements) and multiplicity |
| where a value comes from, how it is transformed, where it ends up | a data flow, hop by hop, across services |
| the states something can be in and the transitions the change adds or removes | a state machine, or a transition table |
| which inputs lead to which outcome | a decision table |
| what happens over time: retries, timeouts, a partial rollout | a timeline |
| what differs between old and new | a before/after table |
| which service owns which data, and who reads it | an ownership map |
| none of these, the code is clear | nothing: no figure is better than a decorative one |

Combine them when one does not say it all (a structure, then the one interaction that
changed). Prose between figures says what to notice.

## How to draw

Draw in Mermaid: a fenced block marked `mermaid`. fr's browser view draws it in the
theme's colours, as atf-web does everywhere; the terminal viewer shows its source. Tables
stay Markdown tables.

````markdown
```mermaid
flowchart LR
  ctrl["~ RefundController.refund"] -- "client.refund(key)" --> svc["~ RefundService.refund"]
  svc -- "+ seen.contains(key)?" --> seen[("? seen")]
  svc -- "book" --> ledger["ledger"]
  check["− amount #lt;= 0 → reject"]:::removed -.- ctrl
  classDef removed stroke-dasharray: 4 3
```
````

- **Pick the diagram that answers the question** (the table above): `sequenceDiagram`
  for an interaction, `flowchart LR` (or `TD`) for a data flow, ownership or a decision,
  `classDiagram` for a structure with associations and multiplicity, `stateDiagram-v2`
  for states and transitions. A timeline or a decision table is often clearer as a
  Markdown table.
- **Small**: about a dozen nodes or participants at most, labels of a few words: a node
  names the type and method (`RefundService.refund()`), not its parameters. Larger means
  two figures, or less in one.
- **Show the change, not only the code**: start a label with `+` for new, `−` for
  removed, `~` for changed, and say so in a sentence under the figure. A removed step
  stays in the picture, marked (and `:::removed` dashed, with the `classDef` line from
  the example). In a `sequenceDiagram` or `stateDiagram-v2`, mark a message's or a
  transition's text the same way, and use `Note over` for what is gone. In a
  `classDiagram`, `+` and `-` before a member mean public and private: mark a class with
  `<<new>>`, `<<changed>>` or `<<removed>>` on its first line inside the braces.
- Mark what you could not trace with `?` in the label and a dotted edge (`-.->`) instead
  of drawing it as fact.
- **No colours or styles of your own** beyond that `classDef`: the viewer applies the
  theme, and a colour you choose is unreadable in one of light or dark.
- **Syntax that always parses**:
  - in a `flowchart`, put every node and edge label in double quotes
    (`a["RefundService.refund()"]`, `-- "book" -->`); in the other diagrams write names,
    messages and labels without quotes (they would show);
  - write `<`, `>` and `"` inside a label as `#lt;`, `#gt;` and `#quot;`, a line break as
    `<br/>`;
  - never name a node `end` (or `graph`, `class`, `style`); one statement per line.

  A figure that does not parse is shown as its source with an error: check each line
  against these rules before writing it.
- Every node, arrow and label names code that exists: a type, a method, a field, a config
  key, a service. Cite it in the prose under the figure, or rely on the citations in the
  same group's parts and the design entries. Never invent an element to make a picture
  tidy.
- **Say the point in words too**, in the sentences around the figure: in the terminal it
  is only its source.

## Where it goes

- `overview`: the change as a whole. On a multi-service change, almost always a figure of
  how the services and the touched types work together, and what is new in that. End it
  with **what deserves the reviewer's attention, most important first**: a short
  numbered list, one plain sentence each, each linking to its finding or group.
- A group's `why`: the figure for that slice, after the two or three sentences of why.
  On a change of more than a handful of hunks, the risky groups usually each need one:
  the overview shows the whole, not the path inside one slice.
- A `design` entry's `responsibility`: the type's own structure, when its associations or
  members are the point.

Your figures are claims like any other: the verification pass checks them against the
code.
