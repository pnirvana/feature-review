# fr: feature review

Review a large, agent-written change across the worktrees of a feature: a parent
directory with one git worktree per service (or a single worktree). The changes are at
the centre, as in diffview. Why it is built this way: `docs/discovery.md`.

Needs only git and Node 25 or later; `bat` is used for highlighting when it is there.

Colours come from the terminal's theme (light or dark, e.g. any Catppuccin flavour): the
viewer asks the terminal for its background and palette and mixes every tint from them.

## Install

**Needs** git and Node 25 or newer (`node --version`). Nothing is downloaded or built:
everything installed is a link into this checkout, so keep it where it is.

1. **ATF, for the review in the browser** and for agents that prepare reviews as tasks:
   follow [its install guide](https://github.com/pnirvana/agent-task-framework/blob/HEAD/INSTALL.md).
   Its guide asks for Node 18; the review runs inside `atf-web`, so start `atf-web` with
   Node 25 or newer. Only the terminal viewer? Skip this step.

2. **feature-review:**

   ```sh
   git clone https://github.com/pnirvana/feature-review.git
   cd feature-review
   ./install.sh
   ```

   It links the command `fr` into `~/.local/bin` (which must be on your `PATH`) and the
   review into atf-web, then asks which agents get the **`feature-review` skill** (the
   instructions for preparing a review, answering your questions and coordinating) and
   its agent definitions. Enter takes the agents found on this machine.

3. **Check:** `fr --help` prints the help, and `./install.sh --list` shows where the skill
   is. Restart `atf-web` if it was running: it has a **Review** tab. Start a new session
   in your agents, so they find the skill.

### Agents: now or later

Name the agents to skip the question. The same command adds one later; those installed
before stay:

```sh
./install.sh pi copilot     # these two
./install.sh claude         # later: Claude Code too
./install.sh all            # every supported agent
./install.sh --list         # which have it
```

| agent | the skill | the agent definitions |
|---|---|---|
| `pi` | `~/.pi/agent/skills` (or under `$PI_CODING_AGENT_DIR`) | `~/.pi/agent/agents` |
| `copilot` (GitHub Copilot CLI) | `~/.copilot/skills` (or under `$COPILOT_HOME`) | `~/.copilot/agents` |
| `opencode` | `~/.config/opencode/skills` | `~/.config/opencode/agents` |
| `claude` (Claude Code) | `~/.claude/skills` (or under `$CLAUDE_CONFIG_DIR`) | `~/.claude/agents` |
| `codex` | `~/.agents/skills`, which other agents may read too | none: ATF cannot start it as one |

The definitions are `feature-review-prep`, which prepares a review (`--agent
feature-review-prep` when a task is started), `feature-review-hunt`, which hunts for
defects beside it, independently, and `feature-review-ask`, which answers your questions
(`A`). With Codex, start the preparing task without `--agent` and say in
it: "use the `feature-review` skill to prepare the review of `<dir>`".

**Which agent answers `A`:** Pi, unless you choose another: in atf-web, *Settings › Yours
› Workspace: Review*; or in `~/.config/feature-review/config.toml` (`fr config init`
writes the file):

```toml
[agent]
kind = "opencode"     # pi | copilot | opencode | claude | codex
```

The agent asks for permission as it always does, in its terminal: the first time also to
read the skill in this checkout, which is outside the feature's folder. `args` passes it
options of its own, for example Copilot's `--add-dir=<this checkout> --allow-tool=write`.

With opencode 2 the agent opens in opencode's smaller interface (`opencode mini`): the full
one can no longer be started as a given agent or with a given model.

### Update, remove

- **Update:** `git pull`, then `./install.sh` (enter: no new agent), and restart
  `atf-web`. A file or folder of your own where a link would go is kept, and named.
- **Moved the checkout:** run `./install.sh` there; the links follow.
- **Remove:** delete the links: `~/.local/bin/fr`,
  `~/.config/atf/workspaces/feature-review`, those `./install.sh --list` shows, and
  `feature-review-*` in each agent's folder of definitions (the table above).

## In the browser: atf-web

The same review in atf-web, ATF's web UI, as a tab of its own (**Review**). It reads and
writes the same files as `fr`, so the two agree and you can switch between them.

- **By plan, and which of its reviews:** a plan can have several. The picker (beside ←
  →; it shows *plan › review*) opens a popup with two tabs (⌥← ⌥→). **Plans:** each open plan as
  a heading with its project folder, its reviews under it, a filter on top (type, ↑ ↓,
  Enter; Esc closes). It lists, under each plan: the review in its project folder (the feature's folder); each of its
  tasks' directories with one (ATF's task directories: `<project>/T3-cancellation`); a
  review one of its tasks recorded (`atf artifact <task> <dir>/.feature-review/annotations.json`),
  wherever it is; the project's other folders with one. Each row says what kind it is (plan,
  task, recorded, folder, added), where it is, its task (and, in a team's plan, who holds
  it) and when it was prepared. A plan without a review says how to make one. **Another
  folder** (the second tab) is a folder tree of your home folder, as atf-web's Files
  browses: the path on top (each part a way up, ✎ to type one), folders unfolding in place
  (→ unfolds, → again goes in, ← folds and goes up), a folder with a review marked
  *review*, one with reviews inside it says how many. Typing finds a folder below
  the one shown, as Files finds: its name's letters in order (`a/b`: across the path), the
  hits as a tree with the matched letters marked, reviews first; what is inside a review
  is not listed; Esc clears it. Enter (or *Open*) on a review adds
  it to the plan shown and opens it: kept for the project, marked *added* (the coordinator
  does not know it), and taken off the list again with its × (the folder stays). The tab
  starts where you left it, else beside the plan's project. The picker follows the plan in focus (`F`), showing the review
  you last opened there. Each review is back where you left it after a reload of the
  page: the entry, the whole review or not, the scroll and the cursor (kept in this browser).
- **An explorer and a detail:** on the left the review as a list: overview, design,
  changes; **to check**, everything flagged as one list, the most attention first
  (findings, incompatible contracts, callers to check, test flags, names); rollout,
  questions (each with its change; on its page: the change, where it was asked, a link
  there, the diff lines around a line asked on), your comments (the change each is in, its file and hunk, the diff lines
  around it, edit or delete, a link to it there), files by service and kind; **nothing flagged** (what the agent looked at and
  found fine); what `fr check` says. Each entry shows whether it is reviewed and how much
  attention it needs; on the right only the entry selected (the questions, the comments
  and the files: one page each, in reading order). A section's title opens its first entry.
  **Whole review** (`w`) shows every change in reading order as one document; the list
  follows where you are. (The page calls the annotation file's `groups` *changes*.)
- Diffs inline or side by side (`s`), highlighted, the notes under their lines and those
  lines marked in the gutter. **Coverage**, as in `fr`: a dot right after the number of an
  added line, from the service's JaCoCo reports (● a test runs it, ◐ some of its branches
  not, ○ none; hover for the branches), none when the report is older than the file (the
  hunk says so); a file's page says how old the reports are, or that there are none. `f`
  `3` (or *Layers*) hides them. Links between parts of the review and hunk ids
  (`gateway:H3`) select that part.
- **Reviewing**, into the same `state.json` as `fr`: each hunk has a *Reviewed* switch, a
  group or file one for all of it (and the ○ beside an entry in the list). `v` marks the
  hunk under the cursor (`J` `K` move it, a click puts it there) and goes on to the next
  one not reviewed; `u` (or *Next not reviewed*; `n` stays atf-web's *Needs you*) goes there in reading order, across
  groups. **Comments:** click a line number; a file's view has *Comment on the file*;
  each comment can be edited or deleted. A comment (and a question) is Markdown, written
  formatted as it will read: a toolbar (bold, italic, struck, code, link, heading, lists,
  quote, code block) with its keys (`?` lists them), and Markdown typed in it formats as
  you go (`## ` a heading, `- ` a list, `> ` a quote, ```` ``` ```` a code block,
  `**bold**`, `` `code` ``, `[text](url)`); pasted Markdown comes in formatted, pasted code as a code block with its lines as they were. The
  toolbar lights what is on where the caret is. A code block is highlighted as you write
  in it, in its language (```` ```java ````, or the *language* field the toolbar shows in a
  code block; its label in the corner opens it too); `↑` on its first line or `↓` on its
  last adds a line before or after it to write on. *Markdown*
  (`⌘/`) switches to its source and back; the field remembers which you used. Comments
  written there are kept as Markdown, and `fr` shows them rendered too. **Feedback:** the `!` on a note, a hunk or a
  group (or `!` on the cursor's hunk): helped, missing, wrong or unclear, into the log `fr
  feedback` reads. **Dismissing a finding**, or anything else under *To check*: the ✕ on
  its note, *Dismiss…* on its page, or `x` at the cursor or in the list: won't fix or not relevant, then why (see "Dismissing a finding");
  the list's *Dismissed* section has them, with *Show again*. **Threads:** the merge
  requests' discussions with your comments, under their lines (see "Threads and the merge
  requests"): *reply*, *resolve* (*take over and resolve* on someone else's), *reopen*;
  what needs you is marked in the list's *Comments*; the Overview has the *Discussion* on
  the merge requests as a whole, and a way to start one. **Since round n** (`D`) in the
  bar, once a round was ended: only what changed since open, the rest folded. A hunk's
  head has *base · round 1 · …* (`d` steps through them): the hunk compared with the code
  as that round ended, only what changed since, its notes still under their lines.
- **Asking the agent:** the same agent as `fr`'s `A` (`agent.*` in `fr config`), run
  in a session of atf-web's own, listed under Shells in its terminal panel. Ask about
  anything with the cursor, as in `fr`: it is on a line of the review pane (a line of
  code, or a line of text as the pane wraps it). `j` `k` move it, a click puts it on a
  line; picking an entry in the list, a link or `u` puts it on the first line of what is
  shown (the entry, the hunk). `A` asks there: on a line of code, that line; in a note, the note; on text,
  that line, the question shown under its paragraph (kept as `fr` keeps it, so each
  viewer shows it there). Or ask on a line number (click it: the field comments or
  asks), on a note (*ask*), on a whole entry (*Ask the agent about this* at its end), or
  on the whole change (the Questions page). Every such field also has *Ask the
  coordinator*: the plan's ATF coordinator gets the question with where it was asked,
  typed into its terminal, and answers there (not kept in the review; greyed when the
  coordinator does not run in this atf-web). Each button shows its key: `⌘⏎` the first,
  `⇧⌘⏎` the second, `⌥⌘⏎` the third, `esc` cancels.
  The question shows where it was asked (under the line, the note, the paragraph or the
  item of a change), as a dialogue: your question, the review agent's answer (until it
  writes it into the annotations: that it is answering), then the follow-ups (*Ask a
  follow-up*) in the order asked. Needs an
  atf-web with workspace sessions (`atf.sessions`, ATF docs/workspaces.md).
- **Peek**, over the lower part of the page, as in `fr`: `p` at the cursor lists what its
  line points at, numbered, in `fr`'s order (what the line names first, as it stands
  there: links, hunk ids, files, types; then its note's or entry's citations, links,
  files and types), the first shown; on a line of code, that file whole at that line.
  Code shows as its whole file with the change in place, the lines marked; another part
  of the review as the page shows it. `n` `N` or `1`-`9` another place, `⏎` (*Go
  there*) goes there, `o` opens the line in your editor (atf-web's terminal panel),
  `esc` closes. Links follow the same way: a click on a link (a finding, a change, a
  hunk id) or a cited place (dotted underline) peeks at it; ⌘-click on a link goes there
  at once.
- **Test intents** come before the test's code: one box above the hunk lists each test
  there, what it should show, what it asserts, and its flags that cite no line (those that
  do are under their line). Each test also has a hint over its method in the diff: its
  name, what it should show and what it asserts; a click goes to its intent. The method
  is the first line the test cites, or, cited by its whole hunk, the method found there by
  the test's name (Spock's `def 'name'()`, `@DisplayName("name")`, `nameInCamelCase()`,
  `test_name_in_snake_case`, `Class#method`); none found: the box only.
- **Layers**, as in `fr`: *Layers* in the bar, or `f` then `1`-`7` shows or hides a kind
  of notes and their gutter marks (agent, fr, coverage, your comments, questions, the
  threads others started on the merge requests, static analysis; `f` `0`
  all); `a` hides the notes in and around the code (their gutter marks stay); `h` the
  notes of the cursor's hunk (also *notes* on the hunk). Kept in this browser (not `h`).
  `←` goes to the list.
- **Whitespace hidden:** `W`, or *Whitespace changes* under *Layers*, as in `fr` (see
  "Whitespace and line endings"); *show* on a hunk shows its own. Kept in this browser.
- **Searching a hunk:** `/` in the review searches the code of the hunk under the cursor.
  The field opens in that hunk's header (it stays at the top while the hunk scrolls), the
  hunk outlined: the term, the matches counted and highlighted as you type, the search on the
  first one (the cursor stays where it is until `⏎`). `↓` `↑` or `ctrl-j` `ctrl-k` the next, previous match (around within
  the hunk), `⏎` puts the cursor on it (`ctrl-j` `ctrl-k` in the review then go on with that
  search), `esc` ends the search, the cursor where it was; a click elsewhere ends it too. While it is open, keys go to the field, not `j` `k`. (`/` in the list filters the
  list.)
- **Searching the page:** `Tab` in the search field (or a click on *in this hunk ▾*)
  switches it to *this page* (everything shown: code and text) and back. `/…/` searches a
  regular expression; plain text otherwise, any case.
- **Searching the whole review:** `S` (or *Search* in the bar), a search of its own in a
  popup: the agent's prose (intent, design, groups, findings, contracts, callers, tests,
  names, rollout), the answers, the comments and replies, and every hunk's code (folded
  ones, removed lines too) with the notes under its lines. The results are grouped by
  chapter (the list's sections; a change is a chapter with its prose and its code), each
  with its excerpt, the hit marked (code: its line and the lines around it). `↓` `↑` or
  `ctrl-j` `ctrl-k` choose, `⏎` goes there (the hunk opened, the cursor on the line, the term
  marked), `esc` closes. After it, `ctrl-j` `ctrl-k` in the review go to the next, previous
  result; `esc` clears the marks; `S` shows the list again, as it was.
- **Getting around the list:** over it, an index of its sections (a click: that section,
  its first entry open; the section at the top of the list is marked; a dot: open
  high-attention entries) and a filter (`/`: the entries whose text has it; `esc` clears
  it, `⏎` or `↓` into the list). In the list, `J` `K` go to the next or previous section,
  `1`-`9` to that section of the index.
- **Focus:** picking an entry with the mouse gives the review pane the keys (`J` `K` `v`
  `p` work at once; `j` `k` in the list keep them there). `Tab` and `⇧Tab` go from pane to
  pane (the list, the review, the peek when open), not through every button.
- **Back and forward:** ← → in the bar, `ctrl-o` `ctrl-i`, or the mouse's buttons: where
  you were before a jump (an entry picked, a link followed, `⏎` in the peek, `u`, the
  whole review switched), with its scroll and cursor; moving in the list and scrolling
  are not jumps.
- Keys while the list or the detail has the focus: `j` `k`, `J` `K` (the next, previous
  hunk), `ctrl-d` `ctrl-u` (half a page, the cursor with it), `ctrl-f` `ctrl-b` (a page;
  also page down, page up), `⏎` `←` (between the two), `v` `V` `u` `!` `x` `A` `p` `o`,
  `d` `D`, `/` (the hunk, the page), `S` (the whole review), `w`, `s`, `r` (read again), `?` (the keys, with a field that finds one by key or
  by what it does; atf-web's own: `⌘K`, then `?`).

- **The last unsent text is kept:** `esc` by accident, or the wrong line: the next field
  you open for a comment, question or reply has it, wherever that is, also after a reload.
  Sent or emptied, it is gone. (An edit's is only for that edit.)
- **vi keys** in the fields you write in, when atf-web's vi mode is on (its *Settings*;
  `vi_mode` in `[web]`), the formatted view included: `esc` to normal mode, where `⏎` sends
  and `esc` cancels. A line is a paragraph, a list item or a line of code; formatting stays,
  also through `dd` `p` and `u`. The search and filter fields have none: `esc` closes them.

`install.sh` links `web/` to `~/.config/atf/workspaces/feature-review`; reload atf-web's
page. After an update of `web/server.mjs` or `src/`, restart atf-web.

## Preparing a review: the agent

The annotations come from a dedicated agent, not the one that made the change. The ATF
coordinator starts it as a task once the implementing agents are done, for example
`atf-herdr spawn T9 --agent feature-review-prep`. The task names the feature directory,
the intent (the issue text) and any other checkouts to search for consumers. The agent
reads the change and writes `<dir>/.feature-review/annotations.json`. It changes no
code. It runs `fr check` until the file is clean, stamps it, and finishes the task with
how to open the review and what needs a real read.

Beside it, the coordinator starts a second agent, `feature-review-hunt`, which sees only
the change and looks for what breaks (`references/hunt.md`). It writes its findings to
`<dir>/.feature-review/hunt.json` (`fr check --hunt` checks them), without seeing the
prep agent's work. The prep agent merges them before its verification: the ones it had
too, rated at the higher of the two levels with the disagreement said in the note, and
shown as *found twice*; the ones it missed, added, shown as *found by the hunt*; the wrong ones left out, with the reason in its final message.
Two independent passes find more than one, and a serious finding one of them rated
down comes back up.

`agent/skill/feature-review/SKILL.md` holds its procedure and rules. Its references
hold the method, one file per concern as in review-agents: behaviour, design, language
and tests, contracts and callers, then a verification pass that tries to refute it all;
`writing.md` says where each result goes in fr's file. The skill uses
the Agent Skills format, so harnesses other than Pi can load it too.

### Guidelines: your team's rules

Besides what a code review always looks for (the behaviour step reads every changed
line for defects), the agent holds the change to the rules `fr guidelines <dir>` lists,
plain Markdown at four levels; the narrower wins:

| level | where | written by |
|---|---|---|
| organisation | `~/.config/feature-review/guidelines/*.md` | you, once: every review |
| agents | what the coding agents that wrote the change are told: `~/.pi/agent/AGENTS.md` (or `CLAUDE.md`, `AGENTS.override.md`), `APPEND_SYSTEM.md`, Copilot CLI's `~/.copilot/copilot-instructions.md` and `~/.copilot/instructions/**/*.instructions.md` (`COPILOT_HOME`, and the folders in `COPILOT_CUSTOM_INSTRUCTIONS_DIRS`), `~/.claude/CLAUDE.md`, `~/.codex/AGENTS.md`, opencode's, Gemini's, and the `AGENTS.md` / `CLAUDE.md` in the feature directory and above it | you, for your agents |
| repository | what the worktree has: `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `.pi/APPEND_SYSTEM.md`, `.github/copilot-instructions.md`, `.github/instructions/**/*.instructions.md`, Cursor's, Junie's, Cline's rules, ADRs (`docs/adr/`), and a module's own `AGENTS.md` | the team, committed |
| feature | `<dir>/.feature-review/guidelines/*.md`, and `guidelines = ["…"]` in `<dir>/feature-review.toml` (files or folders, relative to `<dir>`) | the coordinator, from the plan and your word; you |

From the agents' files the prep agent takes only the rules about code (not how to
commit or talk); a change that breaks a rule its authors were given is a finding even
where the codebase does the same elsewhere. The coordinator writes the feature's rules,
and the coding constraints it gave the implementing agents in their tasks, before it
starts the prep agent
(`references/rounds.md`, *Before the review is prepared*). Tell it, or the ask agent
(`A`), "for this feature, …" and the rule goes there; a rule for every review goes to
your folder only on your word. A finding that rests on a guideline says which, as
*found by guideline: … § …* beside its badge. Leave out formatting and what the build's
checks enforce already. `fr check` warns about a file `guidelines` names that is not
there.

## Asking while you review

`A` asks an agent about the line under the cursor. In the overview it asks about the
entry under the cursor (a design note, a name, a contract, a rollout step, or the tab
itself), and the answer shows under that entry; in the Questions tab, about the whole
change. Asked on text rather than a line of code (a group's header or description, a
part's note, the intent), the question and its answer show under the paragraph asked
on; asked on a note in the diff (a finding, a test's intent, an answer), right under that
note, whatever the answer cites. Asked on an answer, the follow-up goes under it: a
thread, which the agent reads as the place asked about. The question is written in the same multi-line field as a comment; fr sends it
with the place (repository, file, line, hunk, group, the line's text or the note under
the cursor) to an agent in a herdr pane beside fr. The first question opens that pane and
starts the agent there (`agent.kind`, Pi by default) as the agent definition
`feature-review-ask` (`agent/agents/feature-review-ask.md`: its model, thinking level,
tools and instructions), named `fr-<feature>`, or
`fr-<feature>-2` and so on when that name is taken. fr records its pane in
`<dir>/.feature-review/agent.json` and only ever sends to that pane, never to another
agent with a similar name.

The agent answers in its pane, where you can go on talking to it ("this line" there
means the cursor, which fr keeps in `<dir>/.feature-review/cursor.json`), and in the
annotation file's `explanations`: under the line, your question above the answer, marked
EXPLAINED and tinted apart from the prepared review, and in the overview's Questions tab.
Until the answer is there, your question shows at its line as ASKED and the header counts
the questions waiting: fr keeps what it sent in the review state, and the agent's answer
carries the question's id. When it arrives, its block shows again if you hid its notes
(`h`) or folded it, without moving your view. `f` `5` hides the answers; space folds one
to a single line. `x` on an answer you no longer need (in the diff or the Questions tab), twice,
deletes it with its question, and `x` on a question still waiting deletes that. The
deletion is kept in the review state, not in the agent's file (the agent rewrites it and
would bring the answer back): fr shows it nowhere again, `--print` included. Its instructions: `references/answering.md` in the
skill. `A` needs herdr; outside it, it says so.

**An answer as a review comment.** Ask the agent in its pane ("put that in a comment on
this line", "add the second point as a review comment"): it writes the comment with
`fr comment`, in Markdown, at the line (or file) you name, or where you asked the
question. It shows as your other comments do, rendered, marked "written by the agent",
and you can edit or delete it. Ask it to change or remove one it wrote ("shorten that
comment", "drop the second point"): it edits that comment in place (`--edit`) or deletes
it, instead of adding another beside it. It cannot change your own comments.

```sh
fr comment <dir> --at <repo>/<file>:<line> <<'EOF'      # :-9 a removed line; no :line the file
## Markdown
EOF
fr comment <dir> --question q-… --text '…'             # where that question was asked
fr comment <dir> --list [--json]                        # the comments: id, place, author
fr comment <dir> --edit <id> <<'EOF'                    # a new text for one the agent wrote
…
EOF
fr comment <dir> --delete <id>                          # delete one the agent wrote
```

**Which model.** The definition pins none, so the agent uses Pi's default, and the
flash on starting it says which. Set `agent.model` (e.g. `"anthropic/claude-sonnet-5-5"`)
for the ask agent alone, or uncomment `model:` and `thinking:` in a copy of the
definition in `~/.pi/agent/agents` (install.sh links fr's; replace the link with a file).
A running agent keeps its model: close its pane, and the next `A` starts a new one.

## Settings

`~/.config/feature-review/config.toml` (or under `$XDG_CONFIG_HOME`). `fr config init`
writes it with every option commented out and explained; `fr config` shows the settings
in effect and where each comes from.

The agent that answers questions (`agent.*`) and the feedback file can also be set in
atf-web: *Settings › Yours › Workspace: Review*. They count in the terminal too, and win
over this file (an environment variable wins over both). Choosing another agent there
leaves out this file's model, arguments and definition, which are for its own. A change
starts a new agent at the next question; the one before stays open until you close it.
The other settings are the terminal viewer's only.

| setting | default | |
|---|---|---|
| `viewer.vi_mode` | `false` | vi keys in the terminal viewer's comment field; the browser follows atf-web's own vi mode (`$FR_VI_MODE`, else `$ATF_VI_MODE`, override it) |
| `viewer.layout` | `"auto"` | `split`, `unified`, or split from 110 columns |
| `viewer.lens` | `"groups"` | the lens to open in when there are annotations |
| `viewer.highlight` | `"auto"` | `bat` when installed, `builtin`, `none` |
| `viewer.editor` | `""` | the command `o` opens a line with; `""`: `$VISUAL`, else `$EDITOR`, else `vi` |
| `agent.kind` | `"pi"` | the agent `A` starts beside fr, as herdr names it (`pi`, `copilot`, `opencode`, `claude`, `codex`; `$FR_AGENT` overrides it) |
| `agent.definition` | `"feature-review-ask"` | the agent definition it runs as. Copilot, opencode, Claude: the one of that name they find themselves (`install.sh` links fr's). Pi, or not installed: fr's own, overridden by one of that name in `~/.pi/agent/agents` or the project's `.pi/agents`; `""`: none |
| `agent.model` | `""` | its model, winning over the definition's (`""`: the definition's, else the agent's default; `$FR_AGENT_MODEL`) |
| `agent.args` | `""` | extra arguments for it, split at spaces (`$FR_AGENT_ARGS`) |
| `feedback.file` | `""` | where `!` appends its entries; `""`: `$XDG_STATE_HOME/feature-review/feedback.jsonl`, else `~/.local/state/…` (`$FR_FEEDBACK` overrides it) |
| `theme.background` | `"auto"` | ask the terminal, or `light`, `dark`, `"#rrggbb"` where it does not answer (some multiplexers); `$FR_BACKGROUND` overrides it |
| `theme.bat_light` | `"GitHub"` | bat's theme on a light background (`$BAT_THEME`, when set, wins for both) |
| `theme.bat_dark` | `""` | bat's theme on a dark one (`""`: bat's default) |

A command-line flag (`--layout`, `--lens`, `--highlight`) wins over the environment,
which wins over the file. A wrong value or an unknown key is an error that says where.

```sh
git clone <this repository> ~/feature-review
ln -s ~/feature-review/bin/fr.mjs ~/.local/bin/fr   # or: npm link

fr ~/work/idempotent-refunds        # the viewer
fr ~/work/idempotent-refunds --print | less -R
```

## What it shows

- Each worktree from its **merge base with origin's default branch** (`origin/HEAD`) to
  its **working tree**: uncommitted and untracked files are part of the change and marked
  `● uncommitted`. Without `origin/HEAD` (a remote added by hand, or none), fr guesses:
  another remote's default branch, else `<remote>/main` or `master`, else the local
  `main` or `master`, and says "(guessed)". Override the base in `<dir>/feature-review.toml`:
  `base = "origin/release"`, or per worktree `[base]` with `gateway = "origin/feature-x"`.
- One heading per service (branch, base, size, uncommitted files, reviewed count), then
  its files and hunks, side by side from 110 columns, unified below.
- The repositories are only read; the working tree is read through a copy of the index.

### What fr checks itself

Facts the tool verifies, apart from the agent's words: blue badges, in a block under the
hunk or file they are about. A filled badge with yellow text asks you to look; an outlined
one is information. Colour says who speaks (blue fr, the agent's notes their own, your
comments magenta), not the kind of fact. Only git is needed.

- **Verified mechanical**, folded like reviewed hunks (a glance, then `v`):
  - `WHITESPACE ONLY`: re-indented, re-wrapped or other line endings, the same words in the
    same order. Spaces inside a string are not whitespace; nor is indentation in Python,
    YAML and Makefiles.
  - `MOVED`: every changed line is part of a block of 3 lines (or a whole short block, at
    least 20 letters or digits) removed or added elsewhere in the change, in any file or
    service, with where to (`moved to gateway:H4`). A hunk partly moved says how much:
    `PARTLY MOVED 5 of 9 changed lines`.
  - `RENAMED ONLY`: a file renamed with its content unchanged.
  - `RENAMED`: a Java, Kotlin, Groovy or Scala file renamed or moved to another package
    whose only changes are its `package` line and imports, each explained: an import of
    its old package it now needs, one of its new package it no longer needs, or one that
    follows another class renamed in the change. A new import of anything else is not
    mechanical (it can change what a name means).
  - `IMPORTS ONLY`: a JVM file whose only change is imports that follow a class renamed or
    moved in the change (in any service), or that were only reordered.

  A group the agent calls mechanical says how many of its hunks are not verified.
- **Tests and code**, paired by name in the same repository (`FooTest`, `FooTests`,
  `FooIT`, `FooSpec`, `test_foo.py`, `foo_test.py`, `foo.spec.ts`):
  - on a changed source file: `TEST CHANGED`, `TEST NOT CHANGED` or `NO TEST`, with the
    test's name (verified mechanical changes need none); on a test file: `TESTS` and its
    code, when that changed too. In the services lens a changed test comes right after
    its code instead of in file order; `gt` jumps between the two in either lens;
  - `EXISTING TEST CHANGED` on a hunk that changes or removes lines of an existing test
    whose code changes too: the expected values may have been made to fit the code;
  - `TEST DELETED`.
- **Weakened tests**, read from each changed test file before and after (JUnit, AssertJ,
  Mockito, Spock, pytest, unittest, Jest-style; line based, so a hint, not a proof):
  - `ASSERTION REMOVED` (when the file has fewer assertions, not merely moved ones; the
    file says `FEWER ASSERTIONS 5 → 3`);
  - `ASSERTION LOOSENED`: an exact check traded for a weaker one (`assertEquals →
    assertNotNull`, `times → atLeast`), or values for wildcards (`any()`, Spock's `_`);
  - `EXPECTED VALUE CHANGED`: the same assertion with another value (`10 → 20`), and
    with which code when that changed too;
  - `TEST DISABLED` (`@Disabled`, `@Ignore`, `@pytest.mark.skip`, `it.skip`, assumptions),
    `CATCHES ANY EXCEPTION`, `LONGER TIMEOUT`;
  - `ASSERTS NOTHING` or `ONLY CHECKS NOTHING IS THROWN` on a new test, with its name, to
    hold against what it claims.

- **Coverage of the changed lines**, from the JaCoCo reports a build left in the
  worktrees (Maven `target/site/*/jacoco.xml`, Gradle `build/reports/jacoco/*/*.xml`, in
  any module; or `[coverage] <worktree> = ["path/to/jacoco.xml"]` in
  `<dir>/feature-review.toml`). Each added line gets a dot right after its number: `●`
  a test runs it, `◐` some branches are not taken, `○` no test runs it (a shape apart
  from the bars `▌` of findings in the gutter). Each hunk says `NOT COVERED 2 of 8
  changed lines · not run: 7, 14, 18-19; branches not taken: 5, 13`, `BRANCHES NOT
  TAKEN` or `COVERED`. JaCoCo counts a line's branches but does not say which was not
  taken; where the code says it, fr does, under the line: an `if` or loop whose body
  never ran is `NEVER ENTERED`, one whose body ran but was never skipped `NEVER
  SKIPPED`. Elsewhere the `◐` alone says it. Several reports are merged. A report
  older than a file marks nothing in it (`COVERAGE OUT OF DATE`: its line numbers may
  have moved). The service's heading says how old the reports are, or that there is none.
- **Static analysis of the changed lines**, from SARIF reports, which most analysers
  write: SpotBugs, PMD, Checkstyle, ruff, ansible-lint, kube-linter, … one reader for all
  of them. **The prep agent runs them** in a copy of each worktree, since no repository
  can be relied on to have them configured, and leaves the reports in
  `<dir>/.feature-review/analysis/<worktree>/` (its skill's `references/analysis.md`);
  their paths are the copy's, matched to the change's files by their end. fr also reads
  what a build left in a worktree (`*.sarif`, `*.sarif.json` or `*sarif*.json` under
  `target/` or `build/` of any module, or at its top), or `[analysis] <worktree> =
  ["path/to/report.sarif"]` in `<dir>/feature-review.toml`. As Sonar's *new code*: only
  the issues on lines the change added, each under its line (`SPOTBUGS
  NP_NULL_ON_SOME_PATH: …`: the tool, its rule and message); the whole file's are the
  CI's quality gate. An issue spanning lines shows on the first added one; mechanical
  hunks (moved, reformatted) get none; suppressed issues and those a baseline marks
  absent are left out. A report older than a file shows nothing in it (`ANALYSIS OUT OF
  DATE`). The service's heading says how old the reports are. Its own layer (`f` `7`).
  In the browser, an analyser's **errors** (its serious issues; warnings and notes stay
  in the code only) are also listed in *To check* (`ANALYSIS: SPOTBUGS`), until a finding
  of the agent cites their line: the agent judges each, real or a false alarm, so one
  issue is never listed twice. Its page shows the rule, a link to it, and the hunk.
  `fr check` warns about a service whose code changed with no report, an unreadable
  report, or reports older than the code (a re-review runs them again).

`fr hunks` lists the signals too (`mechanical: true` in `--json`), so the agent need not
explain what fr has verified.

## Reviewing

| keys | |
|---|---|
| `]u` `[u` | next / previous hunk not reviewed yet |
| `v` | mark the hunk reviewed and go on to the next one (on a file line: the file) |
| `V` | the whole file reviewed (again: not reviewed) |
| `tab` | lens: the agent's groups, or the services |
| `m` | the overview: design, names, contracts, rollout, questions |
| `]]` `[[` · `]h` `[h` · `]g` `[g` · `]c` `[c` · `]t` `[t` | file (or part) · hunk · group (or service) · comment · thread that needs you |
| `gt` | from code to its test in the change, or back (`⏎` on a `TESTS` line: that file) |
| `⏎` | on an unchanged caller in the diff: show its code, or hide it |
| `f` | show or hide kinds of markers, notes and marks: `1` agent · `2` fr · `3` coverage · `4` your comments · `5` questions · `6` threads others started · `7` analysis · `0` all (`f` `1` `2` `4`: coverage alone) |
| `h` | hide every note in the diff block under the cursor (findings, fr's notes, answers, the test's intent; the gutter marks and your comments stay); its `@@` title says how many; again: show them |
| `a` | hide the annotations in and around the code: findings in the diff, fr's notes, test intents (their gutter marks stay; the intent, the groups' reasons and your comments stay); again: show them |
| `space` `z` `Z` | fold the hunk (on a note: the note, to one line, counted in the header) · the file or group · all of them |
| `c` · `e` · `x` | comment on the line (on a file line: the file) · edit · delete (`x` on an answer or a waiting question: delete it, twice) |
| `D` · `d` | since the last round (`fr round` ended it): only the hunks changed since then open, the rest folded · on a hunk: compare it with the last round instead of the base, again: the round before, … the base; see "Rounds of review" |
| `c` · `R` on a comment or thread | reply · resolve it, or open it again (the owner resolves: on someone else's, `R` twice takes it over); `space` opens a resolved one; see "Threads and the merge requests" |
| `R` · `x` on a resolution | confirm it · reopen it (then why); again: taken back; see "Rounds of review" |
| `x` on a finding, a caller to check, a test's flag (in the overview: a flagged name or contract) | dismiss it: `w` won't fix (a deliberate choice) · `n` not relevant (the agent was wrong), then why; see "Dismissing a finding" |
| `R` · `x` `k` on a finding the coordinator proposed to dismiss | accept the proposal (dismissed) · keep the finding (not proposed again); see "The coordinator's first pass" |
| `o` | open the line in `$EDITOR` |
| `p` | peek at the code a note points at, in a pane below; see "Peeking at what a note cites" |
| `A` | ask the agent beside fr about the line under the cursor (in the overview: the entry under it; in the Questions tab: the whole change); see "Asking while you review" |
| `!` | feedback on what is under the cursor: `h` helped · `m` missing here · `w` wrong · `u` unclear, then an optional note |
| `W` | hide the changes of whitespace and line endings; again: show them; see "Whitespace and line endings" |
| `s` · `r` · `/` · `?` · `q` | side by side ↔ inline · reload · search as you type (⏎ keeps the match, esc goes back) · help · quit |

Reviewed hunks and files fold away. A mark is keyed by the hunk's repository, file and
changed lines, so it survives a rebase and resets when the hunk changes. A comment
follows its line when the code around it moves, and shows as outdated when the line is
gone. Marks and comments are in `<dir>/.feature-review/state.json`.

### Whitespace and line endings

`W` hides what changed only in whitespace or line endings (CRLF ↔ LF), in the diff and in
the peek; `W` again shows it. It starts off.

- Such lines show as unchanged. A file converted from CRLF to LF, which git shows as one
  hunk of every line, then shows its real changes with 3 lines around them; the rest is a
  `⋯ 43 lines without other changes`. A line with a comment or a note stays in view.
- The hunk says what is hidden (*118 lines changed only in line endings (CRLF → LF)*). A
  hunk with no other change shows no code, only its title: it still counts, and `v` marks it
  (in `fr`, opening it with `space` shows the code).
- What may carry meaning is never hidden: spaces inside a string, words joined or split,
  indentation in Python, YAML and Makefiles, and, outside Java-like languages and JSON, a
  space added or removed beside punctuation. Not recognised: the indentation inside a
  multi-line string (a Java text block), which is hidden like any other.
- Only the view changes: hunks, marks, comments and the agent's notes are the same either
  way. A jump to a hidden line shows that hunk in full. A hunk compared with a round (`d`)
  shows everything.

### Peeking at what a note cites

Notes name other code all the time: the caller a ghost is about, a contract's
consumers, a precedent, the types an answer talks about. `p` on a note shows that code in
a pane over the lower part of the screen; the note and the diff above it stay where they
are. On a line of code, `p` shows that line's whole file, the change in place and the
cursor on the line (to read the code around a hunk without leaving it; `-` narrows it),
then what the notes under the line cite; in the overview,
at what the entry under the cursor cites (on a citation's own row: that one first).

What a note points at, in this order: first what the row under the cursor names, in the
order it stands on the row (put the cursor on the line of the text that names it), then the note's citations (as `fr
check` resolved them), the files its text names (`helm/values.yaml`,
`RefundService.java:12`), and the types, methods and fields it names
(`RefundService.refund`, `IdempotencyKey`, `refundable`), found by their declaration with
`git grep` and marked "found by name": a guess, though one that exists. The code the note
already sits under comes last; when that is all there is, fr says so. When there is more
than one place, a line under the pane's title lists them, numbered, the one shown marked:
a row has no column cursor, so `p` starts on the first and the digit picks another.

The pane shows the file around the cited lines, marked in the gutter. A file in the
change shows with the change in place, its removed lines among the others, and code at
the base or outside the feature says so. The pane has a cursor of its own, starting on
the cited lines (the review's stays marked, dim); the footer says where it is.

| in the peek | |
|---|---|
| `j` `k` · `ctrl-d` `ctrl-u` · `gg` `G` | move the cursor, the pane scrolling with it |
| `n` `N` · `1`-`9` | the next / previous place the note points at · the one with that number in the list |
| `+` `-` | more / less around it, up to the whole file (the cursor stays on its line) |
| `=` | full screen, or back |
| `⏎` | go to the cursor's line in the review (when it is in the change); `gt` comes back to where you were, the peek open again |
| `o` | open the cursor's line in `$EDITOR` (code at the base: a read-only copy) |
| `esc` `p` | close it: you are where you were |

A note's text can also point at another part of the review: a finding, a group, a
design entry, a name or a contract, as a link the agent writes
(`[the check-then-act finding](#finding:check-then-act)`, shown as its text), or a hunk
id (`gateway:H3`). These join the same list: the pane shows that part as the review does
(a finding with its code, a group with its why and parts, an overview entry), and `⏎`
goes there, into the overview for an entry of it; `gt` comes back. A link that points
nowhere says so; `fr check` reports it, and warns where a note refers to another part in
words only.

### Threads and the merge requests

The review holds the merge requests' discussions too, not only your comments: a thread
sits under its line (one on a merge request as a whole at the top, under *Discussion*),
with who started it, its replies, and its state: open, **addressed** (the author resolved
your thread on GitLab: yours to verify) or **resolved**. Whoever opened a thread resolves
it, unless you take it over (a colleague asked your opinion and it became yours). fr marks
what needs you: a thread to verify, one awaiting your reply, one you took over. Reply
(`c` on it, *reply* in the browser), resolve or reopen (`R`, *resolve*). A resolved
thread folds to its head. In the browser's list, *Comments* holds your comments and the
threads in three groups: *Needs you*, *Open*, and *Resolved* (folded: a click on it opens
it). The bar shows which round of review it is (*Round 2*; its tooltip: when the last one
ended).

fr does not talk to GitLab: the plan's coordinator does (`references/rounds.md` in the
skill). It imports the discussions, as GitLab's API gives them, and sends what you wrote,
**only once you confirm** what it lists. fr shows where each of yours stands: *not on
GitLab yet*, *changed since posted*, *to send to GitLab* (a reply or a resolve). For your
own agents' work, before any merge request, the coordinator turns comments into tasks
instead, and links each to them. The agents read the threads (`fr comment --list --json`)
and link them (`#thread:<id>`, `p` peeks).

```sh
glab api "projects/<id>/merge_requests/<iid>/discussions?per_page=100" \
  | fr thread <dir> --import - --repo <worktree> --me <your GitLab username> --mr-url <URL>
fr thread <dir> --pending [--json]           # what waits to go to GitLab: post, edit, reply, resolve, delete
fr thread <dir> --link <id> --url <note URL> --ref <discussion id>   # posted (--reply <rid>: a reply; --kind task --ref T5: a task)
fr thread <dir> --synced <id> | --forget <id>   # resolved or reopened there, deleted there
fr thread <dir> --take <id> | --resolve <id> | --reopen <id>
fr comment <dir> --reply <id> --text '…'      # the agent's reply, for you
fr comment <dir> --at <worktree> --text '…'   # on the merge request as a whole
```

### Rounds of review

A review goes in rounds: you comment, the authors change the code, you look again. `fr
round <dir>` ends a round. The coordinator runs it before it brings the authors' update
into the worktrees. For each worktree it records the code as you saw it, uncommitted work
too, under a ref of its own (`refs/feature-review/<feature>/round-<n>`), without touching
the worktree. From then on:

- `D` in `fr` (*Since round n* in the browser's bar) shows only the hunks changed since
  the round ended, marked *changed since round n*; the rest fold, as reviewed hunks do.
  Rebasing onto a newer base does not count as a change: a hunk is compared by its changed
  lines, not its position.
- `d` on a hunk (*base · round n* in its head, in the browser) compares that hunk with
  the code as the last round ended instead of the base: only what changed since then,
  in place, its findings and comments still under their lines (those on lines it no
  longer shows: above the code, or below it in the browser). Again: the round before,
  … then the base. When the base moved too, it says so (its own changes show as well).
- The summary says which round you are in; comments, threads and dismissals keep the
  round they were made in; the round's annotations are kept in
  `.feature-review/rounds/<n>/`.

```sh
fr round <dir> --note 'first pass'      # end the round under review
fr round <dir> --list [--json]          # the rounds ended, and each worktree's recorded code
fr round <dir> --brief [--json]         # what a re-review starts from
```

Then a re-review: the prep agent (`agent/skill/feature-review/references/rereview.md`)
updates the annotations for what changed and writes, for every finding of the round
before and every thread that asked for a change, whether it is resolved, partly, not, or
obsolete, how, and the code that does it (`resolutions`, docs/annotations.md). You check
each and give your verdict:

- A finding resolved or obsolete leaves the list and shows under *Resolved since round
  n*, at the top in `fr` (an entry of its own in the browser), as the round had it, with
  how it was resolved. One partly or not resolved stays, its resolution under it.
- A thread's resolution shows under the thread.
- `R` confirms one, `x` reopens it (why, in a sentence: the next round reads it); again,
  taken back. In the browser: Confirm, Reopen; on its page, the next one still to decide
  is then selected. On a thread of yours, confirming resolves
  it (sent to GitLab once you confirm, as any resolved state) and reopening opens it again.
- In the browser, a resolution's page shows what changed for it: each hunk it cites that
  changed since the round, compared with the round (*base* in its head: its whole change),
  to mark reviewed there (`v`, *Reviewed*, `V` for all of them). *Other changes since round
  n*, the section's last entry, has the changed hunks no resolution cites: the section is
  everything that changed.
- The summary counts the resolutions to confirm. They stay in fr: never posted.

```sh
fr resolution <dir> --list [--json]     # the resolutions, and your verdicts
fr resolution <dir> --confirm <id> | --reopen <id> [--reason '…'] | --undo <id>
```

### Dismissing a finding

Some findings are not relevant, or not fixing them is a deliberate choice. `x` on one
(in `fr`, or in the browser: `x`, or the ✕ on its note, *Dismiss…* on its page) asks
which: **won't fix** or **not relevant** (the agent was wrong: also recorded as feedback,
`wrong`), then why, in a sentence. The finding is no longer shown; the browser lists it
under *Dismissed*, with *Show again*. The dismissal is in the review state
(`state.json`), not in the annotation file, so a new run of the agent does not bring it
back: written again as it was, it stays hidden; reworded, or citing the same lines with
the same kind, or with its id, it shows folded, "like one you dismissed", with your
reason (`space` opens it in `fr`, *show* in the browser). The agent is told about the
dismissals (`fr dismiss --list --json`), and `fr check` warns about a finding like a
dismissed one, so it drops it or says what changed.

```sh
fr dismiss <dir> --finding <id|#n> --wontfix --reason '…'   # or --irrelevant; #n: its place, from 1
fr dismiss <dir> --list [--json]                            # the dismissed, and whether the file still has them
fr dismiss <dir> --undo <id>                                # show it again
```

The coordinator or the ask agent can dismiss one on your word the same way.

**The rest of *To check*** is dismissed the same way: a caller to check, a contract, a
test's flags (all of them; its intent stays), a flagged name, an analyser's error (its
note stays under the line). These the agent words anew each round, so fr knows one again
by what it is about: the caller's lines and the changed file it depends on; the
contract's, the test's or the name's own name; the analyser's rule, message and line of
code. It stays dismissed in later rounds, reworded or not, until it says something worse
(a caller that was *unclear* now *breaks*, a test has a new kind of flag) or its line of
code changes (an analyser's error). On the command line: `--finding caller#2`,
`contract#1`, `test#3`, `name#1` (its place in its list, from 1).

### The coordinator's first pass

Before you read a review, the coordinator goes through its findings (its instructions:
the skill's `references/rounds.md`, *The first pass*). It may **propose** a dismissal,
never make one: the finding stays in front of you, with the reason, marked *dismissal
proposed* in *To check* and on its note. `R` (or *Dismiss it*) accepts it: it is
dismissed, as if you had, saying who proposed it. *Keep it* (or `x` then `k`) rejects it,
with why if you like: it stays, and is not proposed again. `x` then `a` also accepts.

On your **own** agents' work, it also **fixes** the objective defects (a bug the code
shows, a compile break, a broken caller, a weak test, an analyser's error confirmed real)
before you see them: it ends a round, sends the fixes to the implementing agents, and the
re-review writes how each was resolved. You start at round 2, with *Resolved since round
1* on top. Design, naming, scope, contracts and rollout stay yours. Mark a feature as
your own work in `<dir>/feature-review.toml`:

```toml
own = true    # the coordinator may fix findings before you read them; without it (a colleague's merge request) it only proposes
```

```sh
fr dismiss <dir> --finding <id> --wontfix --reason '…' --propose   # the coordinator; --by: who (default coordinator)
fr dismiss <dir> --proposals [--json]                             # the proposals, and what you decided
fr dismiss <dir> --accept <id>  |  --reject <id> [--reason '…']   # your word, from the command line
```

### Feedback: does fr earn its place?

`!` records, at the cursor, that what is there **helped**, that something is **missing**
there (a line nothing flagged but should have), that it is **wrong** (noise, a false
alarm, a bad explanation), or that it is **unclear** (right, perhaps, but it had to be
read twice or asked about), with an optional note. Each entry keeps what it was about (a
kind such as `fr:not-covered`, `agent:ghost:unclear`, `agent:finding:deleted-check`,
`code`), where, and the text as it was shown, so it reads after the worktrees are gone.

One log for every feature, on this machine only (`feedback.file`). `fr feedback
[--since 2w] [--json]` reads it back: counts by kind, then the wrong, missing, unclear and
helped entries with their notes. A kind marked wrong more than it helps is a candidate
to drop or tune; the missing ones say what to detect or ask the agent for next; the unclear ones, how the
agent's writing (`references/writing.md`) should change.

## The agent's annotations

An agent writes `<dir>/.feature-review/annotations.json` (format: `docs/annotations.md`):
feature groups across services with their why and risk, and notes on design, names,
tests, unchanged callers and contracts. Every claim cites code; the tool shows the code.

```sh
fr hunks <dir>            # the hunks with ids (gateway:H3) for the agent to cite
fr check <dir>            # every citation resolves? enums known? every hunk in a group?
fr check <dir> --stamp    # once clean: record the state of the code the notes fit
```

With annotations, the viewer opens in the **groups lens**: the groups in the agent's
reading order (riskiest first), each with its parts across services, then **Not
grouped**: every hunk no group explains. `tab` switches to the services lens. `]u` and
`v` follow the lens's reading order; `v` on a group line marks the whole group. A group
the agent calls mechanical starts folded and says "claimed, not verified". The viewer
reloads the file when the agent rewrites it, and says when the notes may be stale.

**Findings sit in the diff, under the line they are about**, and the line is marked in
the gutter (▌: cyan the agent, blue fr, magenta your comment). You read the change and
see there what is smelly about it, instead of matching a quoted line below to the diff:

- the agent's **findings** (`DELETED CHECK` under the removed check, with its note);
- **unchanged callers** that depend on a changed line, as one line naming the caller
  (`BREAKS A CALLER`, `CALLER TO CHECK`, `CALLER STILL FINE`); `⏎` shows its code;
- test **flags** that cite a line (a loosened assertion under the old line);
- fr's own test signals (`ASSERTION LOOSENED`, `EXPECTED VALUE CHANGED`, …).

What explains *why* stays above the code: a test's **intent** (the behaviour it
specifies, what it really asserts) comes before the test's code. A folded hunk, file or
group counts its findings. Text in the annotations is Markdown.

`m` opens the **overview**, the map of the change beyond its hunks, one tab each:
**Design** (types and responsibilities, new dependencies, signals, how the codebase does
it, the agent's opinion labelled as such), **Names** (flagged ones first, beside what the
codebase calls the same thing), **Contracts** (backward compatible or not, the fields
side by side, consumers changed or not) and **Rollout** (the deploy order, what breaks
while only some services are deployed, configuration). `h`/`l` or `1`-`4` switch tabs;
`⏎` on a citation of the change goes to that code in the review, on other code (an
unchanged consumer, another checkout) shows it in place; `m` goes back. Facts the tool
checks itself are marked **FR NOTICED**, apart from the agent's words.
`fr --print --overview` prints it.

## Development

```sh
npm test                          # node --test; test/viewer.test.mjs drives the viewer
                                  # through a fake terminal (keys in, screens out)
node test/fixture.mjs /tmp/sample [--annotate]  # a sample feature (with annotations) to try fr on
```

The atf-web workspace: `web/` (the page: `client.mjs`, `diff.mjs`, `fr.css`; the server
part: `server.mjs`), its data from `src/model.mjs`. To try it on the sample, `atf init`
and `atf plan new` in `/tmp/sample/feature`, then open atf-web's Review tab.

`src/md/` and `src/ui/textfield.mjs` are copied from agent-task-framework (each file
says from where and what changed).
