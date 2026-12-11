import express from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { createPool, migrate, getFileAccess, canWrite } from './db.js';
import { createStorage } from './storage.js';
import { createDiscovery, extensionOf } from './discovery.js';
import { wopiRouter, wrap, WOPI_TOKEN, WOPI_TOKEN_TTL_MS } from './wopi.js';
import { signToken, verifyToken, csrfToken, checkCsrf, hashPassword, verifyPassword } from './security.js';
import * as views from './views.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SESSION = 'session';
const SESSION_COOKIE = 'bohbo_docs_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const UPLOAD_TYPES = ['docx', 'xlsx', 'pptx', 'doc', 'xls', 'ppt', 'odt', 'ods', 'odp', 'rtf', 'csv', 'txt'];
const NEW_KINDS = {
  docx: 'Untitled document.docx',
  xlsx: 'Untitled spreadsheet.xlsx',
  pptx: 'Untitled presentation.pptx',
};

export function createApp({ config, pool, storage, discovery }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback, uniquelocal');

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.maxUploadBytes, files: 1 },
  });

  app.use('/static', express.static(path.join(here, '..', 'public'), { maxAge: '1h' }));
  app.get('/healthz', (req, res) => res.send('ok'));

  // The editing engine talks to these; they use their own access tokens.
  app.use('/wopi', wopiRouter({ config, pool, storage }));

  app.use(express.urlencoded({ extended: false, limit: '64kb' }));

  // Sign-in cookie → req.user
  app.use(wrap(async (req, res, next) => {
    const raw = readCookie(req, SESSION_COOKIE);
    const session = verifyToken(config.secret, SESSION, raw);
    if (session) {
      const { rows } = await pool.query('SELECT id, email, name FROM users WHERE id = $1', [session.u]);
      if (rows[0]) {
        req.user = rows[0];
        req.sessionToken = raw;
        res.locals.csrf = csrfToken(config.secret, raw);
      }
    }
    next();
  }));

  // Forms must come from Bohbo Docs itself.
  app.use((req, res, next) => {
    if (req.method !== 'POST') return next();
    const origin = req.get('Origin');
    if (origin && origin !== config.publicOrigin) return res.status(403).send('Request from another site was blocked.');
    next();
  });

  const requireUser = (req, res, next) => (req.user ? next() : res.redirect('/login'));
  const requireCsrf = (req, res, next) =>
    checkCsrf(config.secret, req.sessionToken, req.body && req.body._csrf)
      ? next()
      : res.status(403).send('This form expired. Go back, refresh the page and try again.');
  const page = (req, extra) => ({ user: req.user, csrf: res_csrf(req), ...extra });
  const res_csrf = (req) => (req.sessionToken ? csrfToken(config.secret, req.sessionToken) : '');

  function startSession(res, userId) {
    const token = signToken(config.secret, SESSION, { u: userId }, SESSION_TTL_MS);
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.secureCookies,
      maxAge: SESSION_TTL_MS,
      path: '/',
    });
  }

  // ---- Accounts ----

  app.get('/login', (req, res) => (req.user ? res.redirect('/') : res.send(views.authPage({ mode: 'login', allowSignup: config.allowSignup }))));

  app.post('/login', wrap(async (req, res) => {
    const email = normEmail(req.body.email);
    const { rows } = await pool.query('SELECT id, password_hash FROM users WHERE email = $1', [email]);
    const ok = rows[0] && (await verifyPassword(String(req.body.password || ''), rows[0].password_hash));
    if (!ok) {
      return res.status(401).send(views.authPage({ mode: 'login', email, allowSignup: config.allowSignup, error: 'That email and password do not match.' }));
    }
    startSession(res, rows[0].id);
    res.redirect('/');
  }));

  app.get('/signup', (req, res) => {
    if (!config.allowSignup) return res.redirect('/login');
    res.send(views.authPage({ mode: 'signup' }));
  });

  app.post('/signup', wrap(async (req, res) => {
    if (!config.allowSignup) return res.redirect('/login');
    const email = normEmail(req.body.email);
    const name = cleanText(req.body.name, 100);
    const password = String(req.body.password || '');
    const fail = (error) => res.status(400).send(views.authPage({ mode: 'signup', email, name, error }));
    if (!name) return fail('Please enter your name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('Please enter a valid email address.');
    if (password.length < 8) return fail('Please use a password of at least 8 characters.');
    const hash = await hashPassword(password);
    const { rows } = await pool.query(
      'INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3) ON CONFLICT (email) DO NOTHING RETURNING id',
      [email, name, hash],
    );
    if (!rows[0]) return fail('An account with that email already exists. Try signing in.');
    startSession(res, rows[0].id);
    res.redirect('/');
  }));

  app.post('/logout', requireUser, requireCsrf, (req, res) => {
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.redirect('/login');
  });

  // ---- Files ----

  app.get('/', requireUser, wrap(async (req, res) => {
    const mine = await pool.query('SELECT * FROM files WHERE owner_id = $1 ORDER BY updated_at DESC', [req.user.id]);
    const shared = await pool.query(
      `SELECT f.*, s.role, u.name AS owner_name FROM shares s
         JOIN files f ON f.id = s.file_id JOIN users u ON u.id = f.owner_id
        WHERE s.user_id = $1 ORDER BY f.updated_at DESC`,
      [req.user.id],
    );
    res.send(views.homePage(page(req, {
      mine: mine.rows,
      shared: shared.rows,
      flash: req.query.msg ? String(req.query.msg).slice(0, 200) : '',
      accept: UPLOAD_TYPES.map((e) => `.${e}`).join(','),
    })));
  }));

  async function createFile(ownerId, name, data) {
    const id = crypto.randomUUID();
    const now = new Date();
    await storage.write(id, data);
    await pool.query(
      `INSERT INTO files (id, owner_id, name, size, created_at, updated_at, updated_by)
       VALUES ($1, $2, $3, $4, $5, $5, $2)`,
      [id, ownerId, name, data.length, now],
    );
    return id;
  }

  app.post('/files/new', requireUser, requireCsrf, wrap(async (req, res) => {
    const kind = String(req.body.kind || '');
    if (!NEW_KINDS[kind]) return res.status(400).send('Unknown file type.');
    const template = await fs.readFile(path.join(here, '..', 'templates', `blank.${kind}`));
    const id = await createFile(req.user.id, NEW_KINDS[kind], template);
    res.redirect(`/edit/${id}`);
  }));

  app.post('/files/upload', requireUser, (req, res, next) => {
    upload.single('file')(req, res, (err) => {
      if (err) {
        const msg = err.code === 'LIMIT_FILE_SIZE' ? `That file is larger than ${Math.round(config.maxUploadBytes / 1048576)} MB.` : 'The upload did not work. Please try again.';
        return res.redirect(`/?msg=${encodeURIComponent(msg)}`);
      }
      next();
    });
  }, requireCsrf, wrap(async (req, res) => {
    if (!req.file) return res.redirect(`/?msg=${encodeURIComponent('Choose a file to upload.')}`);
    const name = cleanFileName(Buffer.from(req.file.originalname, 'latin1').toString('utf8'));
    if (!UPLOAD_TYPES.includes(extensionOf(name))) {
      return res.redirect(`/?msg=${encodeURIComponent('Bohbo Docs opens Word, Excel, PowerPoint and OpenDocument files, plus CSV and text.')}`);
    }
    await createFile(req.user.id, name, req.file.buffer);
    res.redirect(`/?msg=${encodeURIComponent(`Uploaded ${name}.`)}`);
  }));

  // Loads a file the signed-in user can open, or answers 404.
  const loadFile = wrap(async (req, res, next) => {
    const file = isUuid(req.params.id) ? await getFileAccess(pool, req.params.id, req.user.id) : null;
    if (!file) return res.status(404).send(views.errorPage(page(req, { title: 'File not found', message: 'This file does not exist, or it has not been shared with you.' })));
    req.doc = file;
    next();
  });
  const ownerOnly = (req, res, next) =>
    req.doc.role === 'owner' ? next() : res.status(403).send(views.errorPage(page(req, { title: 'Not allowed', message: 'Only the owner of this file can do that.' })));

  app.get('/files/:id/download', requireUser, loadFile, wrap(async (req, res) => {
    const data = await storage.read(req.doc.id);
    res.attachment(req.doc.name).type('application/octet-stream').send(data);
  }));

  app.get('/files/:id/rename', requireUser, loadFile, ownerOnly, (req, res) => res.send(views.renamePage(page(req, { file: req.doc }))));

  app.post('/files/:id/rename', requireUser, requireCsrf, loadFile, ownerOnly, wrap(async (req, res) => {
    let name = cleanFileName(req.body.name);
    const ext = extensionOf(req.doc.name);
    if (!name) return res.status(400).send(views.renamePage(page(req, { file: req.doc, error: 'Please enter a name.' })));
    if (extensionOf(name) !== ext) name = `${name}.${ext}`; // keep the file type
    await pool.query('UPDATE files SET name = $2 WHERE id = $1', [req.doc.id, name]);
    res.redirect('/');
  }));

  app.post('/files/:id/delete', requireUser, requireCsrf, loadFile, ownerOnly, wrap(async (req, res) => {
    await pool.query('DELETE FROM files WHERE id = $1', [req.doc.id]);
    await storage.remove(req.doc.id);
    res.redirect(`/?msg=${encodeURIComponent(`Deleted ${req.doc.name}.`)}`);
  }));

  app.post('/files/:id/leave', requireUser, requireCsrf, loadFile, wrap(async (req, res) => {
    await pool.query('DELETE FROM shares WHERE file_id = $1 AND user_id = $2', [req.doc.id, req.user.id]);
    res.redirect('/');
  }));

  const showShare = async (req, res, error, status = 200) => {
    const { rows } = await pool.query(
      `SELECT s.user_id, s.role, u.name, u.email FROM shares s JOIN users u ON u.id = s.user_id
        WHERE s.file_id = $1 ORDER BY u.name`,
      [req.doc.id],
    );
    res.status(status).send(views.sharePage(page(req, { file: req.doc, shares: rows, error })));
  };

  app.get('/files/:id/share', requireUser, loadFile, ownerOnly, wrap((req, res) => showShare(req, res)));

  app.post('/files/:id/share', requireUser, requireCsrf, loadFile, ownerOnly, wrap(async (req, res) => {
    const email = normEmail(req.body.email);
    const role = req.body.role === 'viewer' ? 'viewer' : 'editor';
    const { rows } = await pool.query('SELECT id FROM users WHERE email = $1', [email]);
    if (!rows[0]) return showShare(req, res, `No Bohbo Docs account uses ${email}. Ask them to create one first.`, 400);
    if (rows[0].id === req.user.id) return showShare(req, res, 'You already own this file.', 400);
    await pool.query(
      `INSERT INTO shares (file_id, user_id, role) VALUES ($1, $2, $3)
       ON CONFLICT (file_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
      [req.doc.id, rows[0].id, role],
    );
    res.redirect(`/files/${req.doc.id}/share`);
  }));

  app.post('/files/:id/unshare', requireUser, requireCsrf, loadFile, ownerOnly, wrap(async (req, res) => {
    const userId = String(req.body.user_id || '');
    if (/^\d+$/.test(userId)) {
      await pool.query('DELETE FROM shares WHERE file_id = $1 AND user_id = $2', [req.doc.id, userId]);
    }
    res.redirect(`/files/${req.doc.id}/share`);
  }));

  // ---- Editor ----

  app.get('/edit/:id', requireUser, loadFile, wrap(async (req, res) => {
    const writable = canWrite(req.doc.role);
    let editorUrl;
    try {
      editorUrl = await discovery.editorUrl(req.doc.name, {
        wopiSrc: `${config.wopiBaseUrl}/wopi/files/${req.doc.id}`,
        writable,
      });
    } catch (err) {
      console.error('Editor engine unavailable:', err.message);
      return res.status(503).send(views.errorPage(page(req, {
        title: 'Editor is starting up',
        message: 'The Bohbo Docs editor is not reachable right now. Wait a minute and refresh. If this continues, restart Bohbo Docs on the server.',
      })));
    }
    if (!editorUrl) {
      return res.status(415).send(views.errorPage(page(req, { title: 'Cannot open this file type', message: 'You can still download it.' })));
    }
    const accessToken = signToken(config.secret, WOPI_TOKEN, { f: req.doc.id, u: req.user.id, w: writable }, WOPI_TOKEN_TTL_MS);
    res.set('Cache-Control', 'no-store');
    res.send(views.editorPage({
      file: req.doc,
      editorUrl,
      accessToken,
      accessTokenTtl: Date.now() + WOPI_TOKEN_TTL_MS,
      publicOrigin: config.publicOrigin,
    }));
  }));

  app.use((req, res) => res.status(404).send(views.errorPage(page(req, { title: 'Page not found', message: 'That page does not exist.' }))));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).send(views.errorPage(page(req, { title: 'Something went wrong', message: 'Please try again in a moment.' })));
  });

  return app;
}

function readCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

const normEmail = (v) => String(v || '').trim().toLowerCase().slice(0, 254);
const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v);

function cleanText(v, max) {
  return String(v || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

function cleanFileName(v) {
  return cleanText(v, 200).replace(/[\\/]/g, '-').replace(/^\.+/, '');
}

async function main() {
  const config = loadConfig();
  const pool = createPool(config.databaseUrl);
  for (let attempt = 1; ; attempt++) {
    try {
      await migrate(pool);
      break;
    } catch (err) {
      if (attempt >= 30) throw err;
      console.log(`Waiting for the database (${err.message})...`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  const storage = createStorage(config.storageDir);
  await storage.init();
  const discovery = createDiscovery({ collaboraUrl: config.collaboraUrl, publicUrl: config.publicUrl });
  createApp({ config, pool, storage, discovery }).listen(config.port, () => {
    console.log(`Bohbo Docs is running on port ${config.port} (public address ${config.publicUrl})`);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err.message);
    process.exit(1);
  });
}
