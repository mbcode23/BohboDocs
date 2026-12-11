import express from 'express';
import { verifyToken } from './security.js';
import { getFileAccess, canWrite } from './db.js';

export const WOPI_TOKEN = 'wopi';
export const WOPI_TOKEN_TTL_MS = 10 * 60 * 60 * 1000; // 10 hours

// The WOPI endpoints the editing engine calls to open and save documents.
// Every call carries an access token tied to one file and one user; access is
// re-checked against the database each time, so removing a share takes effect.
export function wopiRouter({ config, pool, storage }) {
  const router = express.Router();

  async function authorize(req, res, next) {
    const token = verifyToken(config.secret, WOPI_TOKEN, req.query.access_token);
    if (!token || token.f !== req.params.id) return res.sendStatus(401);
    const file = await getFileAccess(pool, req.params.id, token.u);
    if (!file) return res.sendStatus(404);
    const { rows } = await pool.query('SELECT id, name FROM users WHERE id = $1', [token.u]);
    if (!rows[0]) return res.sendStatus(401);
    req.file = file;
    req.wopiUser = rows[0];
    req.writable = token.w === true && canWrite(file.role);
    next();
  }

  // CheckFileInfo
  router.get('/files/:id', wrap(authorize), (req, res) => {
    const f = req.file;
    res.json({
      BaseFileName: f.name,
      Size: Number(f.size),
      Version: String(f.version),
      OwnerId: String(f.owner_id),
      UserId: String(req.wopiUser.id),
      UserFriendlyName: req.wopiUser.name,
      LastModifiedTime: new Date(f.updated_at).toISOString(),
      UserCanWrite: req.writable,
      ReadOnly: !req.writable,
      UserCanNotWriteRelative: true,
      UserCanRename: false,
      PostMessageOrigin: config.publicOrigin,
      ClosePostMessage: true,
      EnableShare: false,
    });
  });

  // GetFile
  router.get('/files/:id/contents', wrap(authorize), wrap(async (req, res) => {
    const data = await storage.read(req.file.id);
    res.set('X-WOPI-ItemVersion', String(req.file.version));
    res.type('application/octet-stream').send(data);
  }));

  // PutFile
  router.post(
    '/files/:id/contents',
    express.raw({ type: () => true, limit: config.maxUploadBytes * 2 }),
    wrap(authorize),
    wrap(async (req, res) => {
      if (!req.writable) return res.sendStatus(401);
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);

      // If someone else saved since this editor loaded, refuse rather than overwrite.
      const expected = req.get('X-COOL-WOPI-Timestamp') || req.get('X-LOOL-WOPI-Timestamp');
      const current = new Date(req.file.updated_at).toISOString();
      if (expected && expected !== current) {
        return res.status(409).json({ COOLStatusCode: 1010 });
      }

      await storage.write(req.file.id, body);
      const now = new Date();
      const { rows } = await pool.query(
        `UPDATE files SET size = $2, version = version + 1, updated_at = $3, updated_by = $4
          WHERE id = $1 RETURNING version, updated_at`,
        [req.file.id, body.length, now, req.wopiUser.id],
      );
      res.set('X-WOPI-ItemVersion', String(rows[0].version));
      res.json({ LastModifiedTime: new Date(rows[0].updated_at).toISOString() });
    }),
  );

  // Other WOPI operations (locks, save-as, rename) are not offered.
  router.post('/files/:id', (req, res) => res.sendStatus(501));

  return router;
}

export function wrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}
