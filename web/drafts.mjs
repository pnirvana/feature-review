// What was typed and not sent: kept in this browser, for the place it was for (a line, a
// reply, a note asked on, …), until it is sent or discarded. Esc by accident, another
// entry picked, the page reloaded: the field opened there again has it.

const KEY = 'fr-web:drafts';
const MAX = 100; // drafts kept, the newest
const DAYS = 30;

/** storage: () → localStorage (it can throw: then nothing is kept). */
export function drafts(storage = () => localStorage, now = Date.now) {
  const read = () => {
    try {
      const all = JSON.parse(storage().getItem(KEY) ?? '{}');
      return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
    } catch {
      return {};
    }
  };
  // read again each time: another tab may have written
  const write = (all) => {
    const rows = Object.entries(all)
      .filter(([, d]) => typeof d?.text === 'string' && now() - d.at < DAYS * 864e5)
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, MAX);
    try {
      storage().setItem(KEY, JSON.stringify(Object.fromEntries(rows)));
      return true;
    } catch {
      return false;
    }
  };
  const get = (key) => {
    const d = read()[key];
    return typeof d?.text === 'string' && now() - d.at < DAYS * 864e5 ? d.text : null;
  };
  const clear = (key) => {
    const all = read();
    if (!(key in all)) return;
    delete all[key];
    write(all);
  };
  /** Keeps `text` for `key`; nothing, or what the field started with (`base`), is no draft. → is there one now? */
  const set = (key, text, base = '') => {
    if (!text.trim() || text.trim() === base.trim()) return clear(key), false;
    return get(key) === text || write({ ...read(), [key]: { text, at: now() } });
  };
  /**
   * Keeps a field's draft as it is written: events of `node` (the field, or what holds it),
   * its text from value(). → {flush(): now → is there a draft?, hold(): not while it is being
   * sent, resume(), done(): sent or discarded}.
   */
  function follow(node, key, value, base = '') {
    let timer = 0;
    let off = false;
    const flush = () => {
      clearTimeout(timer);
      timer = 0;
      if (!node.isConnected) globalThis.removeEventListener?.('pagehide', leave);
      return off ? false : set(key, value(), base);
    };
    // (a field taken from the page meanwhile still has its text: the timer keeps it)
    const soon = () => {
      if (!off && !timer) timer = setTimeout(flush, 300);
    };
    for (const e of ['input', 'keyup', 'click']) node.addEventListener(e, soon);
    const leave = () => void flush();
    globalThis.addEventListener?.('pagehide', leave);
    const stop = () => (clearTimeout(timer), (timer = 0), (off = true));
    return {
      flush,
      hold: () => (flush(), stop()),
      resume: () => void (off = false),
      done: () => (stop(), clear(key), globalThis.removeEventListener?.('pagehide', leave)),
    };
  }
  return { get, set, clear, follow };
}
