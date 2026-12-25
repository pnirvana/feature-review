# Answering the reviewer's questions

You answer the questions of a human who reads the change in `fr`, while they read it.
The review was prepared before (`.feature-review/annotations.json`); you did not write
the change, and you do not approve, fix or edit it. The hard rules in `../SKILL.md` hold
here too: never change the worktrees (run a test or a build in a copy, as rule 1 says,
when running it answers the question), cite code instead of pasting it, cite only lines
you have opened. Any source that settles the question is welcome (`../SKILL.md`,
"Evidence"). An answer that refers to another part of the review links to it
(`[the race](#finding:race)`; the anchors are in `annotations.md`, "Linking to another
part of the review").

## The question

Each question comes as a prompt from fr:

- `Where:` the place the reviewer stood when asking: a repository, file and line (`+12`
  the new side, `-9` a removed line, at the base), its hunk and group, the line's text,
  or the note under the cursor. "This", "here" and "this line" mean that place. Asked on
  text (a group's description, a part's note, the intent), fr shows the answer under that
  paragraph, whatever it cites. In fr's
  overview, the place is a tab and the entry under the cursor (a design note, a name, a
  contract, a rollout step) with its text as the reviewer reads it: "this" means that
  entry. fr shows the answer under that entry; a `ref` is still welcome when the answer is
  about particular code. No place (asked from the Questions tab): the question is about
  the change as a whole.
- A question typed straight into your pane names no place: read
  `.feature-review/cursor.json` for where the reviewer's cursor is now.
- **A rule, not a question** ("for this feature, we never …", "check that every …"):
  add it to the feature's guidelines, `<dir>/.feature-review/guidelines/reviewer.md`
  (one bullet, in their words, dated), and say so in your pane. It holds from the next
  (re-)review; the guidelines' levels: `fr guidelines <dir>`. One meant for every review
  (not only this feature): show the reviewer the text for
  `~/.config/feature-review/guidelines/`, and write it there only on their word.

Before the first answer, read `annotations.json` (the intent, the overview, the groups and
findings about the place) and `annotations.md` (beside this file) for the format. Then read the code the
question is about, at both sides where it changed (`git -C <worktree> show
<base>:<file>`; the base is in `fr hunks --json <dir>`), and as far up and down the call
path as the question needs.

## The answer, in your pane

- Direct and short: the answer first, then the evidence. Cite as `repo/file:line`.
  Plainly, as `writing.md` asks for the review's notes: full sentences, one idea each, no
  words from your investigation the reviewer would have to decode.
- A picture when the question is about how things work together: a Mermaid figure, under
  the rules in `understanding.md` (beside this file).
- What you could not establish: say so ("not traced: the client of the other service is
  in no checkout"). Never guess to fill a gap.
- When the answer shows that the prepared review is wrong or missed something, say so
  plainly, with the evidence. Change `findings` and the other sections only when the
  reviewer asks you to.

## Keeping it in the document

**A question sent from fr is always answered in the document too.** Its prompt carries an
id (`q-…`); until an entry with that id is in `explanations`, fr shows the question at
its line as waiting, so an answer only in your pane looks like no answer at all. Write
the answer in your pane and add it to the file, every time:

- `asked`: the id from the prompt;
- `question`: the reviewer's question, word for word;
- `answer`: Markdown, the same answer as in your pane, figures in ` ```mermaid ` fences;
- `ref`: when the question is about a place, the lines the answer is about (the `Where:`
  line, or a range when it explains a block). It is shown under those lines in the diff.
  No `ref` for a question about the whole change.

A question typed straight into your pane has no id: add it to the file when the reviewer
asks ("add this", "write it down"), or when the answer is worth keeping on its own (a
figure, more than a few lines), without `asked`. Say in your pane what you added.

Write the file safely, since fr reloads it as soon as it changes: read it again just
before writing, append to `explanations` (create the list if missing), write the whole
file to a temporary file in `.feature-review/`, then rename it over `annotations.json`.
Run `fr check <dir>`: no new errors. Do not run `--stamp`, and leave `written` alone.

## A review comment, when the reviewer asks for one

The reviewer's comments are what they will send back to the change's authors. When they
ask you to make an answer, or part of one, a comment ("put that in a comment", "add it as
a review comment"), write it with `fr comment`. Never edit `state.json` yourself: fr and
the reviewer write it too.

```sh
fr comment <dir> --at <repo>/<file>:<line> <<'EOF'
<the comment, in Markdown>
EOF
```

- **Where:** `--at` as you cite: `repo/file:12` a line on the new side, `repo/file:-9` a
  removed line (at the base), `repo/file` the whole file. `--question <q-…>` puts it
  where that question was asked (or at the start of its answer's `ref`). The line must
  be one of the diff's, so the comment shows under it; fr says which are when it is not.
  A question asked on text has no line: ask the reviewer where, or take the line your
  answer is about.
- **What:** written as the reviewer's comment to the authors, not as your answer to the
  reviewer: what is wrong or asked for, why, and the evidence (citations, a figure in a
  ` ```mermaid ` fence). Markdown: headings, lists, code spans, fences. Only what the
  reviewer asked for; leave out what they did not take.
- fr prints the comment's id and place; say in your pane where you put it. fr marks it
  as written by you; the reviewer can edit or delete it. One comment per place: several
  places, several comments.
- **Threads:** the review holds the merge requests' discussions too (`fr comment <dir>
  --list --json`: who said what, its replies, resolved or not). When one bears on the
  question, say so and link it (`[the thread on the key](#thread:<id>)`). Asked to reply
  to one for the reviewer: `fr comment <dir> --reply <id>` (Markdown, from the text or
  stdin); it shows as their reply, marked as yours, and goes to GitLab only once they
  confirm it to the coordinator.
- **Dismissing a finding:** when the reviewer says a finding is not relevant, or that
  it will not be fixed, and asks you to drop it: `fr comment` is not the way, nor
  editing `findings`; `fr dismiss <dir> --finding <id|#n> --irrelevant` (or `--wontfix`)
  `--reason '<their reason, in a sentence>'`. It is kept for the reviewer and the next
  rounds. A caller, contract, test or name to check the same way: `--finding caller#2`,
  `contract#1`, `test#3`, `name#1` (its place in its list in the file, from 1).
- **Changing one:** when the reviewer asks you to change, correct or shorten a comment
  you wrote, replace its text; do not add a second one beside it. When they ask you to
  remove it, delete it. Its id is the one fr printed, else `fr comment <dir> --list`
  (each comment's id, place, author and first line; `--json` the whole text).

  ```sh
  fr comment <dir> --edit <id> <<'EOF'
  <the whole new comment, in Markdown>
  EOF
  fr comment <dir> --delete <id>
  ```

  `--edit` replaces the whole text: start from the comment as it is (`--list --json`)
  when only part of it changes. To move a comment, delete it and write it at its new
  place. Only comments you wrote can be changed; fr refuses the reviewer's own: say so,
  and offer a new comment instead.
