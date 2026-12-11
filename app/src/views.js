import { extensionOf } from './discovery.js';

export const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const KINDS = {
  docx: ['Doc', 'doc'], doc: ['Doc', 'doc'], odt: ['Doc', 'doc'], rtf: ['Doc', 'doc'], txt: ['Text', 'doc'],
  xlsx: ['Sheet', 'sheet'], xls: ['Sheet', 'sheet'], ods: ['Sheet', 'sheet'], csv: ['Sheet', 'sheet'],
  pptx: ['Slides', 'slides'], ppt: ['Slides', 'slides'], odp: ['Slides', 'slides'],
};

function badge(name) {
  const [label, cls] = KINDS[extensionOf(name)] || ['File', 'file'];
  return `<span class="badge ${cls}">${label}</span>`;
}

function when(d) {
  return new Date(d).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' });
}

export function layout({ title, user, csrf, body, flash }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · Bohbo Docs</title>
<link rel="icon" href="/static/logo.png">
<link rel="stylesheet" href="/static/style.css">
</head>
<body>
<header class="top">
  <a href="/" class="brand"><img src="/static/logo.png" alt=""><span>Bohbo Docs</span></a>
  ${user ? `<nav><span class="who">${esc(user.name)}</span>
    <form method="post" action="/logout"><input type="hidden" name="_csrf" value="${esc(csrf)}"><button class="link">Sign out</button></form></nav>` : ''}
</header>
<main>
${flash ? `<p class="flash">${esc(flash)}</p>` : ''}
${body}
</main>
</body>
</html>`;
}

export function authPage({ mode, error, email = '', name = '', allowSignup }) {
  const signup = mode === 'signup';
  return layout({
    title: signup ? 'Create account' : 'Sign in',
    body: `<section class="card narrow">
  <h1>${signup ? 'Create your Bohbo Docs account' : 'Sign in to Bohbo Docs'}</h1>
  ${error ? `<p class="error">${esc(error)}</p>` : ''}
  <form method="post" action="/${signup ? 'signup' : 'login'}" class="stack">
    ${signup ? `<label>Your name <input name="name" value="${esc(name)}" required maxlength="100" autocomplete="name"></label>` : ''}
    <label>Email <input type="email" name="email" value="${esc(email)}" required autocomplete="email"></label>
    <label>Password <input type="password" name="password" required minlength="${signup ? 8 : 1}" autocomplete="${signup ? 'new-password' : 'current-password'}"></label>
    <button class="primary">${signup ? 'Create account' : 'Sign in'}</button>
  </form>
  ${signup
    ? '<p>Already have an account? <a href="/login">Sign in</a></p>'
    : allowSignup ? '<p>New here? <a href="/signup">Create an account</a></p>' : ''}
</section>`,
  });
}

export function homePage({ user, csrf, mine, shared, flash, accept }) {
  const hidden = `<input type="hidden" name="_csrf" value="${esc(csrf)}">`;
  const row = (f, owned) => `<tr>
    <td>${badge(f.name)} <a href="/edit/${f.id}" class="fname">${esc(f.name)}</a></td>
    <td class="muted">${owned ? 'Me' : esc(f.owner_name)}${!owned ? ` · ${esc(f.role === 'editor' ? 'can edit' : 'can view')}` : ''}</td>
    <td class="muted">${when(f.updated_at)}</td>
    <td class="actions">
      <a href="/files/${f.id}/download">Download</a>
      ${owned ? `<a href="/files/${f.id}/share">Share</a><a href="/files/${f.id}/rename">Rename</a>
      <form method="post" action="/files/${f.id}/delete" onsubmit="return confirm('Delete ${esc(f.name.replace(/['"\\\\]/g, ''))}? This cannot be undone.')">${hidden}<button class="link danger">Delete</button></form>`
      : `<form method="post" action="/files/${f.id}/leave">${hidden}<button class="link">Remove</button></form>`}
    </td></tr>`;
  const table = (files, owned, empty) =>
    files.length
      ? `<table class="files"><thead><tr><th>Name</th><th>Owner</th><th>Last changed</th><th></th></tr></thead>
         <tbody>${files.map((f) => row(f, owned)).join('')}</tbody></table>`
      : `<p class="muted">${empty}</p>`;

  return layout({
    title: 'My files',
    user,
    csrf,
    flash,
    body: `<section class="new">
  <h2>Start something new</h2>
  <div class="tiles">
    <form method="post" action="/files/new">${hidden}<input type="hidden" name="kind" value="docx"><button class="tile doc"><span>Doc</span>Document</button></form>
    <form method="post" action="/files/new">${hidden}<input type="hidden" name="kind" value="xlsx"><button class="tile sheet"><span>Sheet</span>Spreadsheet</button></form>
    <form method="post" action="/files/new">${hidden}<input type="hidden" name="kind" value="pptx"><button class="tile slides"><span>Slides</span>Presentation</button></form>
  </div>
  <form method="post" action="/files/upload" enctype="multipart/form-data" class="upload">
    ${hidden}
    <label>Upload a file <input type="file" name="file" accept="${esc(accept)}" required></label>
    <button>Upload</button>
  </form>
</section>
<section><h2>My files</h2>${table(mine, true, 'No files yet. Create one above or upload a Word, Excel or PowerPoint file.')}</section>
<section><h2>Shared with me</h2>${table(shared, false, 'Nothing has been shared with you yet.')}</section>`,
  });
}

export function sharePage({ user, csrf, file, shares, error }) {
  const hidden = `<input type="hidden" name="_csrf" value="${esc(csrf)}">`;
  return layout({
    title: `Share ${file.name}`,
    user,
    csrf,
    body: `<section class="card">
  <p><a href="/">&larr; Back to my files</a></p>
  <h1>Share “${esc(file.name)}”</h1>
  ${error ? `<p class="error">${esc(error)}</p>` : ''}
  <form method="post" action="/files/${file.id}/share" class="inline">
    ${hidden}
    <input type="email" name="email" placeholder="Their Bohbo Docs email" required>
    <select name="role"><option value="editor">Can edit</option><option value="viewer">Can view</option></select>
    <button class="primary">Share</button>
  </form>
  <p class="muted">The person needs a Bohbo Docs account with that email.</p>
  <h2>People with access</h2>
  ${shares.length
    ? `<ul class="people">${shares.map((s) => `<li><strong>${esc(s.name)}</strong> <span class="muted">${esc(s.email)} · ${s.role === 'editor' ? 'can edit' : 'can view'}</span>
        <form method="post" action="/files/${file.id}/unshare">${hidden}<input type="hidden" name="user_id" value="${esc(s.user_id)}"><button class="link danger">Remove</button></form></li>`).join('')}</ul>`
    : '<p class="muted">Only you can open this file.</p>'}
</section>`,
  });
}

export function renamePage({ user, csrf, file, error }) {
  return layout({
    title: `Rename ${file.name}`,
    user,
    csrf,
    body: `<section class="card narrow">
  <p><a href="/">&larr; Back to my files</a></p>
  <h1>Rename file</h1>
  ${error ? `<p class="error">${esc(error)}</p>` : ''}
  <form method="post" action="/files/${file.id}/rename" class="stack">
    <input type="hidden" name="_csrf" value="${esc(csrf)}">
    <label>New name <input name="name" value="${esc(file.name)}" required maxlength="200"></label>
    <button class="primary">Save</button>
  </form>
</section>`,
  });
}

export function editorPage({ file, editorUrl, accessToken, accessTokenTtl, publicOrigin }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(file.name)} · Bohbo Docs</title>
<link rel="icon" href="/static/logo.png">
<style>html,body{margin:0;height:100%;overflow:hidden}iframe{border:0;width:100%;height:100%;display:block}</style>
</head>
<body>
<form id="open" action="${esc(editorUrl)}" method="post" target="editor">
  <input type="hidden" name="access_token" value="${esc(accessToken)}">
  <input type="hidden" name="access_token_ttl" value="${esc(accessTokenTtl)}">
  <input type="hidden" name="ui_defaults" value="UIMode=tabbed;">
</form>
<iframe name="editor" id="editor" title="${esc(file.name)}" allow="clipboard-read *; clipboard-write *; fullscreen"></iframe>
<script>
  const frame = document.getElementById('editor');
  window.addEventListener('message', (event) => {
    if (event.source !== frame.contentWindow) return;
    let msg; try { msg = typeof event.data === 'string' ? JSON.parse(event.data) : event.data; } catch { return; }
    if (!msg || !msg.MessageId) return;
    if (msg.MessageId === 'App_LoadingStatus' && msg.Values && msg.Values.Status === 'Frame_Ready') {
      frame.contentWindow.postMessage(JSON.stringify({ MessageId: 'Host_PostmessageReady', SendTime: Date.now(), Values: {} }), '*');
    }
    if (msg.MessageId === 'UI_Close') window.location.href = '/';
  });
  document.getElementById('open').submit();
</script>
</body>
</html>`;
}

export function errorPage({ user, csrf, title, message }) {
  return layout({
    title,
    user,
    csrf,
    body: `<section class="card narrow"><h1>${esc(title)}</h1><p>${esc(message)}</p><p><a href="/">Back to my files</a></p></section>`,
  });
}
