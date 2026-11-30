// The feature-review workspace, server part (docs/web.md): a plan's review, read with fr's
// own modules from the plan's project folder. Only known projects' folders are read
// (atf.project throws for any other).
import fs from 'node:fs';
import path from 'node:path';
import { reviewModel } from '../src/model.mjs';
import { STATE_DIR } from '../src/workspace.mjs';

const has = (dir) => fs.existsSync(path.join(dir, STATE_DIR, 'annotations.json'));
const mtime = (p) => {
  try {
    return fs.statSync(p).mtimeMs;
  } catch {
    return 0;
  }
};

export default function routes(atf) {
  return {
    /** GET reviews: which projects have a review ({root: true|false}). */
    'GET reviews': () => Object.fromEntries(atf.projects().map((p) => [p.root, has(p.dir)])),
    /** GET review?root: the review of that project's folder (src/model.mjs). */
    'GET review': async ({ root }) => {
      const { dir } = atf.project(root);
      if (!has(dir)) return { none: true, dir };
      try {
        return { dir, model: await reviewModel(dir) };
      } catch (e) {
        atf.log(`feature-review: ${dir}: ${e.message}`);
        return { dir, error: e.message };
      }
    },
    /** GET stamp?root: changes when the annotations or the reviewer's state change (the page then reloads). */
    'GET stamp': ({ root }) => {
      const { dir } = atf.project(root);
      const d = path.join(dir, STATE_DIR);
      return { stamp: `${mtime(path.join(d, 'annotations.json'))}:${mtime(path.join(d, 'state.json'))}` };
    },
  };
}
