// Asks the editing engine which editor page opens which file type
// (its /hosting/discovery list), and builds the address the browser loads.

const CACHE_MS = 60 * 60 * 1000;

export function parseDiscovery(xml) {
  const actions = new Map(); // ext -> { edit, view }
  for (const tag of xml.match(/<action\b[^>]*>/g) || []) {
    const attrs = {};
    for (const [, key, value] of tag.matchAll(/([\w:-]+)="([^"]*)"/g)) attrs[key] = decodeXml(value);
    if (!attrs.ext || !attrs.name || !attrs.urlsrc) continue;
    const entry = actions.get(attrs.ext) || {};
    if (attrs.name === 'edit' || attrs.name === 'view') entry[attrs.name] = attrs.urlsrc;
    actions.set(attrs.ext, entry);
  }
  return actions;
}

export function createDiscovery({ collaboraUrl, publicUrl, fetchImpl = fetch }) {
  let cached = null;
  let cachedAt = 0;

  async function load() {
    if (cached && Date.now() - cachedAt < CACHE_MS) return cached;
    const res = await fetchImpl(`${collaboraUrl}/hosting/discovery`);
    if (!res.ok) throw new Error(`The editing engine answered ${res.status} for its discovery list.`);
    const actions = parseDiscovery(await res.text());
    if (actions.size === 0) throw new Error('The editing engine returned an empty discovery list.');
    cached = actions;
    cachedAt = Date.now();
    return cached;
  }

  return {
    // The browser-facing editor address for a file name, or null if the type is unsupported.
    async editorUrl(fileName, { wopiSrc, writable }) {
      const ext = extensionOf(fileName);
      const entry = (await load()).get(ext);
      const urlsrc = entry && ((writable && entry.edit) || entry.view || entry.edit);
      if (!urlsrc) return null;
      // Drop the optional <...> placeholders, and serve it from the public address
      // (the engine reports the internal Docker address it was asked on).
      const internal = new URL(urlsrc.replace(/<[^>]*>/g, ''));
      const url = new URL(internal.pathname + internal.search, new URL(publicUrl).origin);
      url.searchParams.set('WOPISrc', wopiSrc);
      return url.toString();
    },
    async supports(fileName) {
      return (await load()).has(extensionOf(fileName));
    },
    clear() {
      cached = null;
    },
  };
}

export function extensionOf(fileName) {
  const m = /\.([A-Za-z0-9]+)$/.exec(fileName || '');
  return m ? m[1].toLowerCase() : '';
}

function decodeXml(s) {
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'");
}
