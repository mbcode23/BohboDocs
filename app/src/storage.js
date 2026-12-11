import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

// Keeps file contents on disk, one file per document, named by its id.
export function createStorage(dir) {
  const pathFor = (id) => {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('bad file id');
    return path.join(dir, id);
  };
  return {
    async init() {
      await fs.mkdir(dir, { recursive: true });
    },
    read(id) {
      return fs.readFile(pathFor(id));
    },
    // Writes to a temporary file first so a crash never leaves half a document.
    async write(id, data) {
      const target = pathFor(id);
      const tmp = `${target}.${crypto.randomBytes(6).toString('hex')}.tmp`;
      await fs.writeFile(tmp, data);
      await fs.rename(tmp, target);
    },
    async remove(id) {
      await fs.rm(pathFor(id), { force: true });
    },
  };
}
