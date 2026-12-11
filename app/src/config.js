// Reads settings from environment variables. See ../../.env.example.

export function loadConfig(env = process.env) {
  const publicUrl = required(env, 'PUBLIC_URL').replace(/\/+$/, '');
  const secret = required(env, 'APP_SECRET');
  if (secret.length < 32) {
    throw new Error('APP_SECRET must be at least 32 characters. Generate one with: openssl rand -hex 32');
  }
  return {
    port: Number(env.PORT || 3000),
    publicUrl,
    publicOrigin: new URL(publicUrl).origin,
    secret,
    databaseUrl: required(env, 'DATABASE_URL'),
    storageDir: env.STORAGE_DIR || '/data/files',
    // Where the engine is reachable from this app (inside Docker).
    collaboraUrl: (env.COLLABORA_INTERNAL_URL || 'http://collabora:9980').replace(/\/+$/, ''),
    // Where the engine reaches this app's WOPI endpoints (inside Docker).
    wopiBaseUrl: (env.WOPI_BASE_URL || 'http://app:3000').replace(/\/+$/, ''),
    allowSignup: (env.ALLOW_SIGNUP || 'true').toLowerCase() === 'true',
    maxUploadBytes: Number(env.MAX_UPLOAD_MB || 100) * 1024 * 1024,
    secureCookies: publicUrl.startsWith('https://'),
  };
}

function required(env, name) {
  const value = env[name];
  if (!value) throw new Error(`Missing setting ${name}. Add it to your .env file.`);
  return value;
}
