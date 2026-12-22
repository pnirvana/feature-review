# fr in atf-web: a workspace

The review in the browser, as a workspace of atf-web (ATF's web UI). It shows the same
review as the terminal viewer (`fr`): the same files, the same marks, comments and
questions. The reviewer can switch between the two mid-review.

Decided 2026-11-30. What is built is listed under [Steps](#steps).

## Why a second viewer

The terminal viewer is one long document. That suits reading top to bottom, but a review
has parts that are looked up rather than read: a finding, a design entry, a name, a
contract. In a document they are found by scrolling. atf-web is where the plans and agents
that made the change already are, and a browser gives a list beside a detail, links,
popovers and the mouse.

## Decisions

1. **A plugin, not a change to ATF.** atf-web loads workspaces from
   `~/.config/atf/workspaces/<name>/` (ATF `docs/workspaces.md`, API 1). This one lives in
   this repository under `web/`; `install.sh` links it as `feature-review`. ATF is not
   modified from here. What its API lacks is written down under [Asks of ATF](#asks-of-atf).
2. **One review, two viewers.** The workspace's server part (`web/server.mjs`) loads fr's
   own modules: `loadWorkspace`, `checkAnnotations`, `state.mjs`, the signals, the
   callouts and the links. It reads and writes the same `.feature-review/` files, so marks,
   comments and questions made in one viewer show in the other on reload. No second format,
   no sync. The page reloads by itself when the files change (it polls their stamp every
   3 seconds), never while a mouse button is held: a redraw then would replace what was
   pressed and lose the click (`atf.pressing()`, `atf.afterPress()`; ATF's `change` already
   waits).
3. **The review is chosen by plan, then among its reviews.** A plan records its project
   folder: the feature's folder, with one worktree per service, which is what `fr <dir>`
   takes. A review is a folder with `.feature-review/annotations.json`; a plan can have
   several (2026-12-10, with ATF's team plans: a review per task). The server lists, per
   project (`web/server.mjs` reviewsOf): the project folder; each task directory with one
   (a task's `workspace`, `<project>/<name>`); a review a task recorded as an artifact,
   wherever it is; the project's other folders with one (a coordinator's choice); the
   folders added by hand (fr's config folder, `web-reviews.json`, per project; in the home
   folder only). A folder is listed once (by its real path); one a task claims belongs to
   that task's plan, the rest to every plan of the project. Each request names the review
   by its folder, and the server reads only one of that list. The picker is a popup of
   fr's own (not the browser's select): the plans as headings (their project folder
   dimmed), each plan's reviews indented under a guide line, one row each (its kind, where,
   its task and who holds it in a team's plan, when it was prepared), a filter, the keys; and a second tab, Another folder: a folder tree of
   the home folder (`GET folders`: folders only, which hold a review, how many have one
   inside), as atf-web's Files browses, from which a review is added and opened; its find (`GET
   folders-all`: every folder below, fd where installed, none inside a review) matches as
   Files does.
   It follows the plan in focus (`F`), on the review last opened there.
   A plan without one is listed greyed, with how to make one (`fr hunks`, the prep
   agent). A review added by hand is one the coordinator does not know: said in the
   picker's tooltip, with how to record it. Its agent (`A`) starts in the home folder,
   of no project, when it is outside the project (ATF's `atf.sessions` with no root).
4. **An explorer and a detail, not one document.** On the left, the review as a list:
   - Overview: the intent and how it works;
   - Groups, in reading order, each with its risk and progress;
   - Findings, by severity;
   - Design, Names, Contracts, Tests, Unchanged callers (ghosts), Rollout;
   - Questions: waiting and answered;
   - Files, by service.

   The detail on the right shows the selected item only: a group as its why and its hunks
   in order, with findings under their lines; a finding as its note and the code it cites;
   a file as its whole diff. **The whole review** (the groups in reading order, one after
   the other, as `fr` shows them) is a switch, not the default.
5. **The list is also the checklist.** The objection to an explorer: `fr` is one document
   so that nothing is skipped unnoticed, and a list makes skipping easy. Against that:
   every entry that has code shows whether it is reviewed, every section shows how many
   are, and `u` goes to the next entry not reviewed yet, in reading order. A group's detail
   still shows all its hunks.
6. **Links peek.** `[text](#finding:id)`, the hunk ids (`gateway:H3`) and cited ranges
   open in the peek, over the lower part of the page, where the reader is; `⏎` goes
   there, ⌘-click goes at once (decided with the user, 2026-12-01: following a link
   should not lose the place). `p` at the cursor lists what its line points at, as `fr`'s
   peek does (`targetsFor`, src/peek.mjs, run by the server part).
7. **Which task made a hunk** (later). ATF snapshots the working tree when a task starts and
   ends (ATF SPEC §15). The first version names the tasks that changed a file
   (`atf.changes`); per hunk later, from the snapshots.
8. **Keys as in `fr` where atf-web lets them.** atf-web keeps some keys for itself (`c`,
   `a`, `x`, `r`, `s`, `o`, `[`, `]`, …). While the explorer or the detail has the focus
   it handles its own keys first, so `fr`'s keys work there; `?` in the workspace lists
   them.

## Steps

Each step is usable on its own.

1. **Read.** Plans with a review; the explorer and the detail; diffs inline or side by
   side, highlighted, findings and notes under their lines; Markdown; links; the whole
   review; `fr check`'s errors and staleness shown.
2. **Review.** Marking reviewed (a hunk, a file, a group), comments, feedback (`!`),
   dismissing a finding (`x`, the ✕ on its note: won't fix or not relevant; a *Dismissed*
   section to bring one back; discovery §15), the merge requests' threads (replies,
   resolve and take over, what needs the reviewer, how each stands against GitLab; the
   *Discussion* on a merge request as a whole on the Overview), what changed since the
   last round (*Since round n*, `D`; *base · round n* in a hunk's head, `d`), how each issue of the
   round before was resolved (*Resolved since round n*: Confirm, Reopen, its hunks as a diff since the round, to mark
   reviewed there, and the changed hunks none cites; under a thread,
   under a finding still listed), next not reviewed. Comments and questions are written in a Markdown field (`web/mdedit.mjs`):
   formatted as they will read, or their source (`⌘/`); no editor library, the browser's
   contenteditable with atf's renderer one way and a serializer back to Markdown the other.
3. **Ask.** Questions on a line, a note or text, waiting and answered in place, as dialogues (the follow-ups in them);
   the ask agent's pane in atf-web's terminal panel; the peek popover; open in the editor
   (`atf.edit`). The agent turns an answer into a review comment when asked (`fr comment`,
   Markdown, shown rendered and marked as written by the agent), and changes or deletes
   one it wrote when asked (`--edit`, `--delete`) rather than adding another.
4. **The rest.** fr's notes and coverage as layers to show or hide (built: `f`, `a`, `h`,
   *Layers*; the coverage dots of added lines, as `fr`'s gutter), search (⌘K), the tasks that changed a file.

Built: steps 1 to 3 (README.md, "In the browser: atf-web"; `web/`, `src/model.mjs`).
Comments and questions on a line start with the mouse (a line number); `fr` keeps its
keyboard way. Anything shown can be asked about at the cursor, as in `fr`: a line of the
pane (a row of code, or a line of text as the browser wraps it; `j` `k`, a click), and
`A` asks there. Decided with the user (2026-12-01) over a cursor per paragraph and over
asking on selected text: the same model as `fr`. A line of text is kept as `fr` keeps it
(`prose`: the line's text). Since a line wraps differently in each viewer, each shows the
question under the paragraph that contains that text, so a question asked in either
shows in place in both.

Questions can also go to the plan's coordinator (2026-12-01): *Ask the coordinator* beside
*Ask the review agent*, through ATF's `atf.askCoordinator` (no change to ATF). The
coordinator made the plan, so it knows why things were split and decided as they were;
the review agent knows the change and the annotations. The coordinator's answer stays in
its terminal: it does not know fr's answer format, and a conversation with it is not
part of the review.

## Asks of ATF

What the workspace needs from ATF:

- **Sessions of its own** (2026-12-01, decided with the user to change ATF for it): the
  server part starts the ask agent in atf-web's session daemon and types the questions
  in (`atf.sessions`: start, input, get, list, remove; ATF docs/workspaces.md). Built on
  ATF's branch `workspace-sessions`. Without it the page says so and asks nothing.
- **A wider wrap for Mermaid's flowchart labels** (2026-12-22): the agent draws its
  figures in Mermaid, which atf-web draws wherever Markdown is shown
  (`atf.render.markdown`). With Mermaid's default (`flowchart.wrappingWidth` 200) in
  atf-web's monospace font, a label breaks inside a Java name ("RefundControlle / r").
  Until ATF's `mermaidConfig` sets a wider one, fr adds
  `%%{init: {"flowchart": {"wrappingWidth": 400}}}%%` to each figure that sets nothing of
  its own (`web/figures.mjs`), so "source" shows that line too.
