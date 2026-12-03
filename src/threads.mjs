// Threads (discovery §15): the reviewer's comments and the merge requests' discussions, in
// one list in the review state. A thread is a comment (src/state.mjs addComment) with, as
// needed:
//
// - author: {name, me?}: who started it (absent: the reviewer; by: 'agent' when the agent
//   wrote it for them);
// - replies: [{id, author?, text, md?, at, edited?, by?, link?}] in order;
// - status: 'open' | 'addressed' (resolved by someone who does not own it: to verify) |
//   'resolved'; absent: open;
// - owner: {name, me?}: who resolves it (absent: its author; the reviewer when someone asked
//   them and they took it over);
// - links: [{kind ('gitlab' | 'task' | …), url?, id?, at, hash?}]: the other side, set by the
//   coordinator (a thread may go to several tasks); hash: the text as it was posted;
// - remote: {resolved, by?}: GitLab's resolved state as last imported;
// - file null: on the merge request as a whole (the repo's), not on a file.
//
// fr does not talk to GitLab: the coordinator imports the discussions (importThread), says
// what it posted (linkThread), and asks what is waiting to go out (pendingSync). Nothing goes
// out without the reviewer's confirmation: that is the coordinator's rule (rounds.md).
import crypto from 'node:crypto';
import { commentPlace } from './state.mjs';

const newId = () => crypto.randomBytes(4).toString('hex');
export const textHash = (t) => crypto.createHash('sha1').update(String(t ?? '').trim()).digest('hex').slice(0, 12);

/** A person as kept: {name, me?} | null (the reviewer). */
const person = (p) => (p == null ? null : typeof p === 'string' ? { name: p } : { name: String(p.name ?? p.username ?? '?'), ...(p.me ? { me: true } : {}) });
/** The reviewer? (no author: the reviewer wrote it, or the agent for them). */
export const isMe = (p) => p == null || Boolean(p.me);
const samePerson = (a, b) => (isMe(a) && isMe(b)) || (a && b && !isMe(a) && !isMe(b) && a.name === b.name);
export const ownerOf = (c) => c.owner ?? c.author ?? null;
export const statusOf = (c) => c.status ?? 'open';
export const nameOf = (p) => (isMe(p) ? 'you' : p.name);

/** Does the review sync with GitLab at all (a thread linked there)? Else no sync state is shown. */
export const syncing = (st) => (st.comments ?? []).some((c) => (c.links ?? []).some((l) => l.kind === 'gitlab'));
const gitlabLink = (x) => (x.links ?? []).find((l) => l.kind === 'gitlab') ?? (x.link?.kind === 'gitlab' ? x.link : null);

/**
 * How a thread stands against GitLab, for the reviewer: null (not syncing, or not theirs to
 * post), 'unposted' (theirs, not on GitLab yet), 'changed' (edited since posted), 'pending'
 * (a reply or a resolve of theirs to send), 'posted'.
 */
export function syncStateOf(c, on = true) {
  if (!on) return null;
  const link = gitlabLink(c);
  if (!link) return isMe(c.author) ? 'unposted' : null;
  if (isMe(c.author) && link.hash && link.hash !== textHash(c.text)) return 'changed';
  if ((c.replies ?? []).some((r) => isMe(r.author) && (!gitlabLink(r) || (gitlabLink(r).hash && gitlabLink(r).hash !== textHash(r.text))))) return 'pending';
  if (wantResolved(c) != null && wantResolved(c) !== Boolean(c.remote?.resolved)) return 'pending';
  return 'posted';
}
/** What the reviewer wants GitLab's resolved state to be: true, false, or null (addressed: theirs to verify, no change). */
const wantResolved = (c) => (c.resolvable === false ? null : statusOf(c) === 'resolved' ? true : statusOf(c) === 'open' ? false : null);

/**
 * What needs the reviewer in a thread: 'asks you' (the last note names them, @user), 'to verify' (theirs, resolved by someone who does not
 * own it), 'awaiting your reply' (they took part and someone else wrote last), 'yours' (they
 * took it over and it is open), or null (their comment, nobody answered yet: nothing new).
 */
export function needsMe(c, me = null) {
  const s = statusOf(c);
  if (s === 'resolved') return null;
  if (c.resolvable === false) return null; // a single comment on GitLab: nothing to resolve or answer for
  const notes = [{ author: c.author ?? null, text: c.text }, ...(c.replies ?? [])];
  // someone asks them by name (@user: the reviewer's GitLab name, from the import)
  const last = notes.at(-1);
  if (me && !isMe(last.author) && new RegExp(`(^|[^\\w@.-])@${me.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`, 'i').test(String(last.text ?? ''))) return 'asks you';
  if (isMe(ownerOf(c))) {
    if (s === 'addressed') return 'to verify';
    if (!isMe(notes.at(-1).author)) return 'awaiting your reply';
    // a comment of theirs nobody answered yet needs nothing; one they took over is theirs to resolve
    return isMe(c.author) ? null : 'yours';
  }
  if (notes.some((n) => isMe(n.author)) && !isMe(notes.at(-1).author)) return 'awaiting your reply';
  return null;
}

const findThread = (st, id) => {
  const c = (st.comments ?? []).find((x) => x.id === id);
  if (!c) throw new Error(`no thread ${id} (fr comment --list shows them)`);
  return c;
};

/** A reply to a thread: the reviewer's (author null), or the agent's for them (by: 'agent'). → the reply. */
export function replyTo(st, id, text, { author = null, md = true, by = null } = {}) {
  if (!String(text ?? '').trim()) throw new Error('the reply is empty');
  const c = findThread(st, id);
  const r = { id: newId(), ...(author ? { author: person(author) } : {}), text: String(text).trim(), ...(md ? { md: true } : {}), ...(by ? { by } : {}), at: new Date().toISOString(), round: (st.rounds?.length ?? 0) + 1 };
  (c.replies ??= []).push(r);
  return r;
}

/** The reviewer edits or deletes a reply of theirs. */
export function editReply(st, id, replyId, text) {
  const r = (findThread(st, id).replies ?? []).find((x) => x.id === replyId);
  if (!r || !isMe(r.author)) throw new Error('no reply of yours with that id');
  if (!String(text ?? '').trim()) throw new Error('the reply is empty');
  (r.text = String(text).trim()), (r.edited = new Date().toISOString());
  return r;
}
export function deleteReply(st, id, replyId) {
  const c = findThread(st, id);
  const r = (c.replies ?? []).find((x) => x.id === replyId);
  if (!r || !isMe(r.author)) throw new Error('no reply of yours with that id');
  c.replies = c.replies.filter((x) => x !== r);
  if (gitlabLink(r)) (st.unposted ??= []).push({ thread: id, reply: replyId, link: gitlabLink(r), text: r.text, at: new Date().toISOString() });
}

/**
 * Resolve, reopen, or (as GitLab tells) addressed. The owner resolves: a thread someone else
 * owns can be resolved by the reviewer only once they took it over (takeOver).
 */
export function setStatus(st, id, status) {
  if (!['open', 'addressed', 'resolved'].includes(status)) throw new Error(`status: ${status}: open, addressed or resolved`);
  const c = findThread(st, id);
  if (c.resolvable === false) throw new Error('a single comment on GitLab, not a thread: nothing to resolve');
  if (status === 'resolved' && !isMe(ownerOf(c))) throw new Error(`${nameOf(ownerOf(c))} owns this thread: take it over first, or leave it to them`);
  c.status = status;
  c.statusAt = new Date().toISOString();
  return c;
}

/** The reviewer becomes responsible for a thread someone else started (they resolve it from now on). */
export function takeOver(st, id) {
  const c = findThread(st, id);
  c.owner = { me: true, name: 'you' };
  return c;
}

/**
 * Link a thread (or one of its replies) to what the coordinator made of it: a GitLab note
 * or discussion, an ATF task. The text is remembered as posted (hash): an edit after it
 * shows as "changed since posted". A thread can have several (one comment in several tasks).
 */
export function linkThread(st, id, { kind = 'gitlab', url = null, ref = null, reply = null } = {}) {
  const c = findThread(st, id);
  const target = reply ? (c.replies ?? []).find((r) => r.id === reply) : c;
  if (!target) throw new Error(`thread ${id} has no reply ${reply}`);
  if (!url && !ref) throw new Error('link: give its url, or its id there (a task id, a discussion id)');
  // (GitLab's note URL ends in #note_<id>: kept, so an edit or a delete knows its note)
  const note = String(url ?? '').match(/#note_(\d+)$/)?.[1] ?? null;
  const l = { kind: String(kind), ...(url ? { url: String(url) } : {}), ...(ref ? { id: String(ref) } : {}), ...(note ? { note } : {}), at: new Date().toISOString(), hash: textHash(target.text) };
  if (reply) target.link = l;
  else c.links = [...(c.links ?? []).filter((x) => !(x.kind === l.kind && ((l.id && x.id === l.id) || (l.url && x.url === l.url)))), l];
  if (!reply && kind === 'gitlab' && !c.remote) c.remote = { resolved: statusOf(c) === 'resolved' };
  return l;
}

/**
 * A GitLab discussion, as the coordinator reads it, into the review: created, or updated
 * (matched by its discussion id or url). t: {id (the discussion's), url?, repo?, file?,
 * side?, line?, resolved?, resolved_by?, notes: [{id, author: {name, me?} | name, body, at}]}
 * (the first note opens it). Its place is checked against the change (ws): a line no
 * longer in the diff keeps the thread on its file, outdated, as a moved comment does. →
 * {thread, created}.
 */
export function importThread(st, ws, t) {
  const notes = Array.isArray(t?.notes) ? t.notes.filter((n) => n && String(n.body ?? '').trim()) : [];
  if (!t?.id && !t?.url) throw new Error('import: a discussion needs its id (or url)');
  if (!notes.length) throw new Error(`import: discussion ${t.id ?? t.url} has no notes`);
  const match = (l) => l.kind === 'gitlab' && ((t.id && l.id === String(t.id)) || (t.url && l.url === String(t.url)));
  let c = (st.comments ?? []).find((x) => (x.links ?? []).some(match));
  const created = !c;
  const [first, ...rest] = notes;
  if (!c) {
    // where it is: a line of the diff, the file, or the merge request (no file)
    let at = { repo: t.repo ?? null, file: null, side: null, line: null, quote: null, hunk: null };
    if (t.repo && t.file) {
      try {
        at = commentPlace(ws, { repo: t.repo, file: t.file, side: t.side === 'old' ? 'old' : 'new', line: Number.isInteger(t.line) ? t.line : null });
      } catch {
        at = { repo: t.repo, file: t.file, side: t.side === 'old' ? 'old' : 'new', line: Number.isInteger(t.line) ? t.line : null, quote: null, hunk: null };
      }
    }
    c = { id: newId(), ...at, ...(t.resolvable === false ? { resolvable: false } : {}), text: String(first.body).trim(), md: true, at: first.at ?? new Date().toISOString(), ...(isMe(person(first.author)) ? {} : { author: person(first.author) }), links: [{ kind: 'gitlab', ...(t.id ? { id: String(t.id) } : {}), ...(t.url ? { url: String(t.url) } : {}), ...(first.id ? { note: String(first.id) } : {}), at: new Date().toISOString(), hash: textHash(first.body) }], round: (st.rounds?.length ?? 0) + 1 };
    (st.comments ??= []).push(c);
  } else {
    // a single note becomes a thread once someone replies to it (GitLab makes it resolvable)
    if (t.resolvable === false) c.resolvable = false;
    else delete c.resolvable;
    const l = c.links.find(match);
    // the reviewer's text as GitLab has it now: posted as it is here, or not (an edit to send)
    if (textHash(first.body) === textHash(c.text)) l.hash = textHash(c.text);
    if (!isMe(c.author)) (c.text = String(first.body).trim()), (l.hash = textHash(c.text));
  }
  // the replies: matched by their note id, else added
  c.replies ??= [];
  for (const n of rest) {
    const nid = n.id != null ? String(n.id) : null;
    let r = nid ? c.replies.find((x) => x.link?.note === nid || x.link?.id === nid) : null;
    if (!r && isMe(person(n.author))) r = c.replies.find((x) => isMe(x.author) && !x.link && textHash(x.text) === textHash(n.body)); // one of ours, posted
    if (r) {
      r.link = { ...(r.link ?? {}), kind: 'gitlab', ...(nid ? { note: nid } : {}), at: r.link?.at ?? new Date().toISOString(), hash: textHash(n.body) };
      if (!isMe(r.author)) r.text = String(n.body).trim();
      continue;
    }
    c.replies.push({ id: newId(), ...(isMe(person(n.author)) ? {} : { author: person(n.author) }), text: String(n.body).trim(), md: true, at: n.at ?? new Date().toISOString(), round: (st.rounds?.length ?? 0) + 1, link: { kind: 'gitlab', ...(nid ? { note: nid } : {}), at: new Date().toISOString(), hash: textHash(n.body) } });
  }
  // resolved there: a change on GitLab's side wins; the reviewer's own change stays until sent
  const resolved = Boolean(t.resolved);
  const by = t.resolved_by != null ? person(t.resolved_by) : null;
  if (created || Boolean(c.remote?.resolved) !== resolved) {
    // the reviewer resolved someone else's thread there: they took it over
    if (resolved && by && isMe(by) && !isMe(ownerOf(c))) c.owner = { me: true, name: 'you' };
    c.status = !resolved ? 'open' : by == null || samePerson(by, ownerOf(c)) ? 'resolved' : 'addressed';
    if (resolved && by && !samePerson(by, ownerOf(c))) c.resolvedBy = by;
  }
  c.remote = { resolved, ...(by ? { by } : {}) };
  return { thread: c, created };
}

/**
 * What waits to go to GitLab, for the coordinator to show the reviewer (who confirms each):
 * [{action: 'post' | 'edit' | 'reply' | 'edit-reply' | 'resolve' | 'reopen' | 'delete' |
 * 'delete-reply', thread, reply?, repo, file, side, line, text, link?}]. Only the
 * reviewer's own notes (and the agent's, written for them).
 */
export function pendingSync(st) {
  const out = [];
  const place = (c) => ({ repo: c.repo ?? null, file: c.file ?? null, side: c.side ?? null, line: c.line ?? null });
  for (const c of st.comments ?? []) {
    const link = gitlabLink(c);
    if (isMe(c.author)) {
      if (!link) out.push({ action: 'post', thread: c.id, ...place(c), text: c.text });
      else if (link.hash && link.hash !== textHash(c.text)) out.push({ action: 'edit', thread: c.id, ...place(c), text: c.text, link });
    }
    if (!link) continue; // its replies and state go with it, once it is there
    for (const r of c.replies ?? []) {
      if (!isMe(r.author)) continue;
      const rl = gitlabLink(r);
      if (!rl) out.push({ action: 'reply', thread: c.id, reply: r.id, ...place(c), text: r.text, link });
      else if (rl.hash && rl.hash !== textHash(r.text)) out.push({ action: 'edit-reply', thread: c.id, reply: r.id, ...place(c), text: r.text, link: rl });
    }
    const want = wantResolved(c);
    if (want != null && want !== Boolean(c.remote?.resolved)) out.push({ action: want ? 'resolve' : 'reopen', thread: c.id, ...place(c), text: c.text, link });
  }
  for (const u of st.unposted ?? []) out.push({ action: u.reply ? 'delete-reply' : 'delete', thread: u.thread, ...(u.reply ? { reply: u.reply } : {}), text: u.text, link: u.link });
  return out;
}

/** The coordinator deleted it on GitLab (or the reviewer decided not to): off the pending list. */
export function forgetDeleted(st, id) {
  const before = (st.unposted ?? []).length;
  st.unposted = (st.unposted ?? []).filter((u) => u.thread !== id && u.reply !== id);
  return before !== st.unposted.length;
}

/** The coordinator resolved or reopened it on GitLab as the reviewer wanted: in step. */
export function markSynced(st, id) {
  const c = findThread(st, id);
  const want = wantResolved(c);
  if (want != null) c.remote = { ...(c.remote ?? {}), resolved: want };
  return c;
}

/**
 * A discussion as GitLab's API gives it (GET …/merge_requests/:iid/discussions: {id,
 * individual_note, notes: [{id, body, system, author: {username, name}, created_at,
 * resolvable, resolved, resolved_by, position: {new_path, old_path, new_line, old_line}}]})
 * → the form importThread takes, or null (only system notes: "added 1 commit"). repo: the
 * worktree the merge request is of; me: the reviewer's GitLab username; mrUrl: the merge
 * request's web address (a link to the note).
 */
export function fromGitLab(d, { repo = null, me = null, mrUrl = null } = {}) {
  const notes = (Array.isArray(d?.notes) ? d.notes : []).filter((n) => n && !n.system && String(n.body ?? '').trim());
  if (!notes.length) return null;
  const who = (a) => (a ? { name: String(a.username ?? a.name ?? '?'), ...(me && (a.username === me || a.name === me) ? { me: true } : {}) } : null);
  const pos = notes[0].position ?? null;
  const resolvable = notes.filter((n) => n.resolvable);
  const resolved = resolvable.length > 0 && resolvable.every((n) => n.resolved);
  const by = resolvable.find((n) => n.resolved_by)?.resolved_by ?? null;
  const place = pos ? (pos.new_line != null ? { file: pos.new_path, side: 'new', line: pos.new_line } : pos.old_line != null ? { file: pos.old_path ?? pos.new_path, side: 'old', line: pos.old_line } : { file: pos.new_path ?? pos.old_path, side: 'new', line: null }) : {};
  return {
    id: String(d.id),
    ...(mrUrl ? { url: `${String(mrUrl).replace(/#.*$/, '')}#note_${notes[0].id}` } : {}),
    ...(repo ? { repo } : {}),
    ...place,
    // a single comment, not a thread: nothing to resolve
    ...(resolvable.length ? {} : { resolvable: false }),
    resolved,
    ...(resolved && by ? { resolved_by: who(by) } : {}),
    notes: notes.map((n) => ({ id: String(n.id), author: who(n.author), body: n.body, at: n.created_at ?? null })),
  };
}
/** Does this look like GitLab's own form (its notes carry an author's username, or system flags)? */
export const isGitLabDiscussion = (d) => Array.isArray(d?.notes) && d.notes.some((n) => n && (n.author?.username != null || 'system' in n || 'individual_note' in d));
