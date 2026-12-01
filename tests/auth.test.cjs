const assert = require('node:assert/strict');
const { createHash, webcrypto } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

function serviceWorker() {
  const store = {};
  const redirect = 'https://loopify-test.chromiumapp.org/spotify_callback';
  const requests = [];
  let decideRedirect = url => url;
  let refreshCount = 0;
  let onMessage;
  const chrome = {
    identity: {
      getRedirectURL: () => redirect,
      launchWebAuthFlow: async ({ url }) => {
        const auth = new URL(url);
        assert.equal(auth.searchParams.get('redirect_uri'), redirect);
        assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
        const callback = new URL(redirect);
        callback.searchParams.set('code', 'test-code');
        callback.searchParams.set('state', auth.searchParams.get('state'));
        requests.push(auth);
        return decideRedirect(callback).href;
      }
    },
    storage: {
      local: {
        get: async () => ({...store}),
        set: async values => Object.assign(store, values),
        remove: async keys => keys.forEach(key => delete store[key])
      }
    },
    tabs: { onUpdated: { addListener() {} } },
    runtime: { onMessage: { addListener: listener => { onMessage = listener; } } }
  };
  async function fetch(url, { body }) {
    assert.equal(url, 'https://accounts.spotify.com/api/token');
    const params = new URLSearchParams(body);
    assert.equal(params.has('client_secret'), false);
    if (params.get('grant_type') === 'authorization_code') {
      const verifier = params.get('code_verifier');
      assert.match(verifier, /^[A-Za-z0-9_-]{43,128}$/);
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      assert.equal(challenge, requests[requests.length - 1].searchParams.get('code_challenge'));
      return { ok: true, json: async () => ({ access_token: 'first', refresh_token: 'stored', expires_in: 3600 }) };
    }
    assert.equal(params.get('grant_type'), 'refresh_token');
    assert.equal(params.get('refresh_token'), 'stored');
    refreshCount++;
    return { ok: true, json: async () => ({ access_token: 'new', expires_in: 3600 }) };
  }
  const script = readFileSync(join(__dirname, '..', 'background.js'), 'utf8');
  runInNewContext(script, { chrome, fetch, crypto: webcrypto, TextEncoder, URL, URLSearchParams, btoa, console: { error() {} } });
  return {
    store,
    get refreshCount() { return refreshCount; },
    request: type => new Promise(resolve => onMessage({ type }, {}, resolve)),
    withCallback: replacement => { decideRedirect = replacement; }
  };
}

test('OAuth validates PKCE and returns only the access token to the deck', async () => {
  const worker = serviceWorker();
  const result = await worker.request('START_AUTH');
  assert.equal(result.ok, true);
  assert.equal(result.tokens.access_token, 'first');
  assert.equal(result.tokens.refresh_token, undefined);
  assert.equal(worker.store.spotify_tokens.refresh_token, 'stored');
  assert.equal(worker.store.pkce_verifier, undefined);
});

test('OAuth rejects an unexpected callback origin even with the matching state', async () => {
  const worker = serviceWorker();
  worker.withCallback(callback => new URL(callback.pathname + callback.search, 'https://example.test'));
  const result = await worker.request('START_AUTH');
  assert.equal(result.ok, false);
  assert.equal(worker.store.spotify_tokens, undefined);
});

test('concurrent expiry requests refresh once and preserve the refresh token', async () => {
  const worker = serviceWorker();
  assert.equal((await worker.request('START_AUTH')).ok, true);
  worker.store.spotify_expires_at = 0;
  const results = await Promise.all([worker.request('GET_TOKEN'), worker.request('GET_TOKEN')]);
  assert.equal(worker.refreshCount, 1);
  assert.ok(results.every(result => result.tokens.access_token === 'new'));
  assert.equal(worker.store.spotify_tokens.refresh_token, 'stored');
  assert.equal((await worker.request('CLEAR_TOKENS')).ok, true);
  assert.equal((await worker.request('GET_TOKEN')).ok, false);
});
