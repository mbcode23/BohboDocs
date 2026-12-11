// End-to-end tests of the Bohbo Docs app against a real PostgreSQL database.
// Needs TEST_DATABASE_URL (a database these tests may wipe).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { createApp } from '../src/server.js';
import { createPool, migrate } from '../src/db.js';
import { createStorage } from '../src/storage.js';
import { createDiscovery, parseDiscovery } from '../src/discovery.js';

const DB = process.env.TEST_DATABASE_URL;
const PUBLIC = 'https://docs.example.test';

const DISCOVERY_XML = `<?xml version="1.0" encoding="utf-8"?>
<wopi-discovery><net-zone name="external-http">
 <app name="writer"><action default="true" ext="docx" name="edit" urlsrc="http://collabora:9980/browser/abc123/cool.html?"/></app>
 <app name="calc"><action ext="xlsx" name="edit" urlsrc="http://collabora:9980/browser/abc123/cool.html?"/></app>
 <app name="impress"><action ext="pptx" name="edit" urlsrc="http://collabora:9980/browser/abc123/cool.html?&lt;ui=UI_LLCC&amp;&gt;"/></app>
 <app name="text/csv"><action ext="csv" name="view" urlsrc="http://collabora:9980/browser/abc123/cool.html?"/></app>
</net-zone></wopi-discovery>`;

let server, base, pool, storageDir;

before(async () => {
  assert.ok(DB, 'Set TEST_DATABASE_URL to run these tests.');
  const admin = new pg.Client({ connectionString: DB });
  await admin.connect();
  await admin.query('DROP TABLE IF EXISTS shares, files, users CASCADE');
  await admin.end();

  storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bohbo-docs-test-'));
  const config = {
    port: 0,
    publicUrl: PUBLIC,
    publicOrigin: PUBLIC,
    secret: 'x'.repeat(40),
    storageDir,
    collaboraUrl: 'http://collabora:9980',
    wopiBaseUrl: 'http://app:3000',
    allowSignup: true,
    maxUploadBytes: 5 * 1024 * 1024,
    secureCookies: false,
  };
  pool = createPool(DB);
  await migrate(pool);
  await migrate(pool); // running twice must be harmless
  const storage = createStorage(storageDir);
  await storage.init();
  const fetchImpl = async (url) => {
    assert.equal(url, 'http://collabora:9980/hosting/discovery');
    return new Response(DISCOVERY_XML, { status: 200 });
  };
  const discovery = createDiscovery({ collaboraUrl: config.collaboraUrl, publicUrl: PUBLIC, fetchImpl });
  const app = createApp({ config, pool, storage, discovery });
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  server?.close();
  await pool?.end();
  if (storageDir) await fs.rm(storageDir, { recursive: true, force: true });
});

// A tiny browser: keeps the sign-in cookie, reads the form token off pages.
function browser() {
  let cookie = '';
  async function request(method, url, { form, body, headers = {} } = {}) {
    const h = { ...headers };
    if (cookie) h.cookie = cookie;
    let payload = body;
    if (form) {
      payload = new URLSearchParams(form).toString();
      h['content-type'] = 'application/x-www-form-urlencoded';
    }
    const res = await fetch(base + url, { method, headers: h, body: payload, redirect: 'manual' });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return res;
  }
  return {
    get: (url, opts) => request('GET', url, opts),
    post: (url, form, opts = {}) => request('POST', url, { form, ...opts }),
    raw: (method, url, opts) => request(method, url, opts),
    async csrf() {
      const html = await (await request('GET', '/')).text();
      return /name="_csrf" value="([^"]+)"/.exec(html)[1];
    },
  };
}

async function signUp(name, email) {
  const b = browser();
  const res = await b.post('/signup', { name, email, password: 'correct horse battery' });
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/');
  return b;
}

async function newFile(b, kind) {
  const res = await b.post('/files/new', { kind, _csrf: await b.csrf() });
  assert.equal(res.status, 302);
  const id = /\/edit\/([0-9a-f-]+)$/.exec(res.headers.get('location'))[1];
  return id;
}

async function openEditor(b, id) {
  const res = await b.get(`/edit/${id}`);
  assert.equal(res.status, 200);
  const html = await res.text();
  const action = /<form id="open" action="([^"]+)"/.exec(html)[1].replace(/&amp;/g, '&');
  const token = /name="access_token" value="([^"]+)"/.exec(html)[1];
  return { action, token, html };
}

const wopi = (id, token, suffix = '') => `${base}/wopi/files/${id}${suffix}?access_token=${encodeURIComponent(token)}`;

test('discovery list is read, placeholders dropped, public address used', () => {
  const actions = parseDiscovery(DISCOVERY_XML);
  assert.equal(actions.get('pptx').edit, 'http://collabora:9980/browser/abc123/cool.html?<ui=UI_LLCC&>');
  assert.equal(actions.get('csv').view, 'http://collabora:9980/browser/abc123/cool.html?');
});

test('sign up, sign in, wrong password, duplicate email', async () => {
  await signUp('Ada', 'ada@example.com');
  const dup = await browser().post('/signup', { name: 'Ada 2', email: 'ADA@example.com', password: 'another password' });
  assert.equal(dup.status, 400);
  assert.match(await dup.text(), /already exists/);

  const wrong = await browser().post('/login', { email: 'ada@example.com', password: 'nope nope nope' });
  assert.equal(wrong.status, 401);

  const b = browser();
  const ok = await b.post('/login', { email: ' Ada@Example.com ', password: 'correct horse battery' });
  assert.equal(ok.status, 302);
  const home = await b.get('/');
  assert.equal(home.status, 200);
  assert.match(await home.text(), /Start something new/);

  const anon = await browser().get('/');
  assert.equal(anon.status, 302);
  assert.equal(anon.headers.get('location'), '/login');
});

test('new document opens in the editor and the engine can read and save it', async () => {
  const b = await signUp('Bea', 'bea@example.com');
  const id = await newFile(b, 'docx');
  const { action, token } = await openEditor(b, id);

  const url = new URL(action);
  assert.equal(url.origin, PUBLIC);
  assert.equal(url.pathname, '/browser/abc123/cool.html');
  assert.equal(url.searchParams.get('WOPISrc'), `http://app:3000/wopi/files/${id}`);

  const info = await (await fetch(wopi(id, token))).json();
  assert.equal(info.BaseFileName, 'Untitled document.docx');
  assert.equal(info.UserCanWrite, true);
  assert.equal(info.UserFriendlyName, 'Bea');
  assert.equal(info.PostMessageOrigin, PUBLIC);

  const original = Buffer.from(await (await fetch(wopi(id, token, '/contents'))).arrayBuffer());
  const template = await fs.readFile(new URL('../templates/blank.docx', import.meta.url));
  assert.ok(original.equals(template));

  const saved = Buffer.from('new contents');
  const put = await fetch(wopi(id, token, '/contents'), {
    method: 'POST',
    headers: { 'X-COOL-WOPI-Timestamp': info.LastModifiedTime, 'content-type': 'application/octet-stream' },
    body: saved,
  });
  assert.equal(put.status, 200);
  const { LastModifiedTime } = await put.json();
  assert.notEqual(LastModifiedTime, info.LastModifiedTime);

  const after = await (await fetch(wopi(id, token))).json();
  assert.equal(after.Version, '2');
  assert.equal(after.Size, saved.length);
  assert.equal(after.LastModifiedTime, LastModifiedTime);
  const back = Buffer.from(await (await fetch(wopi(id, token, '/contents'))).arrayBuffer());
  assert.ok(back.equals(saved));

  // A save based on an old copy is refused instead of overwriting newer work.
  const stale = await fetch(wopi(id, token, '/contents'), {
    method: 'POST',
    headers: { 'X-COOL-WOPI-Timestamp': info.LastModifiedTime },
    body: Buffer.from('old copy'),
  });
  assert.equal(stale.status, 409);
  assert.equal((await stale.json()).COOLStatusCode, 1010);

  // The download is the saved version.
  const dl = await b.get(`/files/${id}/download`);
  assert.match(dl.headers.get('content-disposition'), /Untitled document\.docx/);
  assert.ok(Buffer.from(await dl.arrayBuffer()).equals(saved));
});

test('spreadsheets and presentations open too', async () => {
  const b = await signUp('Cy', 'cy@example.com');
  for (const kind of ['xlsx', 'pptx']) {
    const id = await newFile(b, kind);
    const { action } = await openEditor(b, id);
    assert.equal(new URL(action).searchParams.get('WOPISrc'), `http://app:3000/wopi/files/${id}`);
  }
});

test('bad or mismatched access tokens are refused', async () => {
  const b = await signUp('Dee', 'dee@example.com');
  const one = await newFile(b, 'docx');
  const two = await newFile(b, 'docx');
  const { token } = await openEditor(b, one);
  assert.equal((await fetch(wopi(two, token))).status, 401);
  assert.equal((await fetch(wopi(one, token + 'x'))).status, 401);
  assert.equal((await fetch(`${base}/wopi/files/${one}`)).status, 401);
});

test('sharing: viewers can read but not save; removing a share cuts access', async () => {
  const owner = await signUp('Eve', 'eve@example.com');
  const friend = await signUp('Finn', 'finn@example.com');
  const outsider = await signUp('Gus', 'gus@example.com');
  const id = await newFile(owner, 'xlsx');

  assert.equal((await friend.get(`/edit/${id}`)).status, 404);

  const noAccount = await owner.post(`/files/${id}/share`, { email: 'nobody@example.com', role: 'viewer', _csrf: await owner.csrf() });
  assert.equal(noAccount.status, 400);

  const share = await owner.post(`/files/${id}/share`, { email: 'FINN@example.com', role: 'viewer', _csrf: await owner.csrf() });
  assert.equal(share.status, 302);
  assert.match(await (await friend.get('/')).text(), /Untitled spreadsheet\.xlsx/);

  const { token } = await openEditor(friend, id);
  const info = await (await fetch(wopi(id, token))).json();
  assert.equal(info.UserCanWrite, false);
  const put = await fetch(wopi(id, token, '/contents'), { method: 'POST', body: Buffer.from('x') });
  assert.equal(put.status, 401);

  // Viewers and outsiders cannot manage the file.
  const del = await friend.post(`/files/${id}/delete`, { _csrf: await friend.csrf() });
  assert.equal(del.status, 403);
  assert.equal((await outsider.get(`/files/${id}/download`)).status, 404);

  // Upgrade to editor: the friend's new editor session can save.
  await owner.post(`/files/${id}/share`, { email: 'finn@example.com', role: 'editor', _csrf: await owner.csrf() });
  const edit = await openEditor(friend, id);
  const info2 = await (await fetch(wopi(id, edit.token))).json();
  assert.equal(info2.UserCanWrite, true);
  const save = await fetch(wopi(id, edit.token, '/contents'), { method: 'POST', body: Buffer.from('by finn') });
  assert.equal(save.status, 200);

  // Remove the share: the still-valid token stops working.
  const friendId = (await pool.query("SELECT id FROM users WHERE email = 'finn@example.com'")).rows[0].id;
  await owner.post(`/files/${id}/unshare`, { user_id: String(friendId), _csrf: await owner.csrf() });
  assert.equal((await fetch(wopi(id, edit.token))).status, 404);
  assert.equal((await friend.get(`/edit/${id}`)).status, 404);
});

test('forms need the page token and must come from Bohbo Docs', async () => {
  const b = await signUp('Hal', 'hal@example.com');
  assert.equal((await b.post('/files/new', { kind: 'docx' })).status, 403);
  assert.equal((await b.post('/files/new', { kind: 'docx', _csrf: 'forged' })).status, 403);
  const cross = await b.post('/files/new', { kind: 'docx', _csrf: await b.csrf() }, { headers: { origin: 'https://evil.example' } });
  assert.equal(cross.status, 403);
  const same = await b.post('/files/new', { kind: 'docx', _csrf: await b.csrf() }, { headers: { origin: PUBLIC } });
  assert.equal(same.status, 302);
});

test('upload, rename keeps the type, delete removes the file', async () => {
  const b = await signUp('Ivy', 'ivy@example.com');
  const csrf = await b.csrf();
  const template = await fs.readFile(new URL('../templates/blank.pptx', import.meta.url));

  const form = new FormData();
  form.append('_csrf', csrf);
  form.append('file', new Blob([template]), 'Quarterly plan.pptx');
  const up = await b.raw('POST', '/files/upload', { body: form });
  assert.equal(up.status, 302);
  assert.match(decodeURIComponent(up.headers.get('location')), /Uploaded Quarterly plan\.pptx/);

  const bad = new FormData();
  bad.append('_csrf', csrf);
  bad.append('file', new Blob([Buffer.from('MZ')]), 'tool.exe');
  const rejected = await b.raw('POST', '/files/upload', { body: bad });
  assert.match(decodeURIComponent(rejected.headers.get('location')), /opens Word, Excel, PowerPoint/);

  const noToken = new FormData();
  noToken.append('file', new Blob([template]), 'x.pptx');
  assert.equal((await b.raw('POST', '/files/upload', { body: noToken })).status, 403);

  const { rows } = await pool.query("SELECT id FROM files WHERE name = 'Quarterly plan.pptx'");
  const id = rows[0].id;
  await b.post(`/files/${id}/rename`, { name: 'Board deck', _csrf: csrf });
  const renamed = (await pool.query('SELECT name FROM files WHERE id = $1', [id])).rows[0].name;
  assert.equal(renamed, 'Board deck.pptx');

  await b.post(`/files/${id}/delete`, { _csrf: csrf });
  assert.equal((await pool.query('SELECT 1 FROM files WHERE id = $1', [id])).rowCount, 0);
  await assert.rejects(fs.access(path.join(storageDir, id)));
});

test('names with quotes cannot break the delete prompt', async () => {
  const b = await signUp('Jo', 'jo@example.com');
  const id = await newFile(b, 'docx');
  await b.post(`/files/${id}/rename`, { name: `Jo's "plan" <b>`, _csrf: await b.csrf() });
  const html = await (await b.get('/')).text();
  const prompt = /onsubmit="return confirm\('([^']*)'\)"/.exec(html);
  assert.ok(prompt, 'delete prompt is a single, well-formed string');
  assert.doesNotMatch(html, /<b>\.docx/);
});
