// The last text typed and not sent: the next field opened has it, wherever that is (esc by
// accident; the wrong line). One text, kept in this browser, so a reload does not lose it.
// An edit of something saved is only for that: `edit` names it.

const KEY = 'fr-web:last-text';

/** storage: () → localStorage (it can throw: then it is kept in this page only). */
export function lastText(storage = () => localStorage) {
  let last = null; // {text, edit}
  try {
    last = JSON.parse(storage().getItem(KEY));
    storage().removeItem('fr-web:drafts'); // (one per place, for a day: 2026-12-07)
  } catch {}
  const set = (v) => {
    last = v;
    try {
      v ? storage().setItem(KEY, JSON.stringify(v)) : storage().removeItem(KEY);
    } catch {}
  };
  const mine = (edit) => typeof last?.text === 'string' && (last.edit ?? null) === edit;
  return {
    /** What a field opens with: null for nothing. */
    get: (edit = null) => (mine(edit) ? last.text : null),
    /** A field closed, not sent. base: the text it was an edit of. Emptied, or unchanged: nothing to keep. */
    keep(text, edit = null, base = '') {
      if (text.trim() && text.trim() !== base.trim()) set({ text, edit });
      else if (mine(edit)) set(null);
    },
    sent: (edit = null) => void (mine(edit) && set(null)),
  };
}
