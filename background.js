/*
  background.js
  - PKCE Authorization Code flow (using chrome.identity.launchWebAuthFlow)
  - Token refresh handling
  - Exposes simple message API:
    - START_AUTH -> triggers auth, returns tokens
    - GET_TOKEN -> returns valid access token (refreshes if needed)
*/
const CLIENT_ID = '41c1eb470de64ba4ab444a32b118437c'; // Your Spotify Client ID
const AUTH_ENDPOINT = 'https://accounts.spotify.com/authorize';
const TOKEN_ENDPOINT = 'https://accounts.spotify.com/api/token';
const SCOPES = [
  'user-read-playback-state',
  'user-modify-playback-state',
  'playlist-modify-private'
].join(' ');

function randomBase64Url(bytes) {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...data)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Base64Url(str) {
  const encoder = new TextEncoder();
  const data = encoder.encode(str);
  const hash = await crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(hash);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  let base64 = btoa(binary);
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function startAuthInteractive() {
  const state = randomBase64Url(24);
  const codeVerifier = randomBase64Url(64);
  const codeChallenge = await sha256Base64Url(codeVerifier);
  const redirectUri = chrome.identity.getRedirectURL('spotify_callback');
  const authUrl = `${AUTH_ENDPOINT}?response_type=code&client_id=${encodeURIComponent(CLIENT_ID)}&scope=${encodeURIComponent(SCOPES)}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(state)}&code_challenge_method=S256&code_challenge=${encodeURIComponent(codeChallenge)}`;

  const result = await chrome.identity.launchWebAuthFlow({ interactive: true, url: authUrl });
  const url = new URL(result);
  const expected = new URL(redirectUri);
  if (url.origin !== expected.origin || url.pathname !== expected.pathname || url.searchParams.get('state') !== state) {
    throw new Error('Invalid Spotify authorization callback');
  }
  if (url.searchParams.has('error')) throw new Error('Spotify authorization was not granted.');
  const code = url.searchParams.get('code');
  if (!code) throw new Error('Spotify returned without an authorization code.');

  const body = new URLSearchParams({
    grant_type: 'authorization_code', code, redirect_uri: redirectUri,
    client_id: CLIENT_ID, code_verifier: codeVerifier
  });
  return exchangeTokens(body);
}

async function exchangeTokens(body, previous) {
  const resp = await fetch(TOKEN_ENDPOINT, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body.toString()
  });
  if (!resp.ok) throw new Error('Spotify token request failed (' + resp.status + ').');
  const tokens = await resp.json();
  const refreshToken = tokens.refresh_token ?? previous?.refresh_token;
  if (!tokens.access_token || !refreshToken || !Number.isFinite(tokens.expires_in) || tokens.expires_in <= 0) {
    throw new Error('Spotify returned an incomplete token response.');
  }
  const next = { access_token: tokens.access_token, refresh_token: refreshToken };
  await chrome.storage.local.set({
    spotify_tokens: next, spotify_expires_at: Date.now() + tokens.expires_in * 1000
  });
  return next.access_token;
}

let authQueue = Promise.resolve();
function queueAuth(command) {
  const result = authQueue.then(command);
  authQueue = result.catch(() => {});
  return result;
}

async function getAccessToken() {
  const {spotify_tokens: tokens, spotify_expires_at: expiresAt} =
    await chrome.storage.local.get(['spotify_tokens', 'spotify_expires_at']);
  if (!tokens) throw new Error('No tokens');
  if (tokens.access_token && expiresAt > Date.now() + 60000) return tokens.access_token;
  return queueAuth(async () => {
    const {spotify_tokens: current, spotify_expires_at: expiry} =
      await chrome.storage.local.get(['spotify_tokens', 'spotify_expires_at']);
    if (!current?.refresh_token) throw new Error('No tokens');
    if (current.access_token && expiry > Date.now() + 60000) return current.access_token;
    const body = new URLSearchParams({
      grant_type: 'refresh_token', refresh_token: current.refresh_token, client_id: CLIENT_ID
    });
    return exchangeTokens(body, current);
  });
}

let mixerQueue = Promise.resolve();
async function mixerCommand(message) {
  const output = {destination:'audio-output', action:message.action, side:message.side, value:message.value};
  const contexts = await chrome.runtime.getContexts({contextTypes:['OFFSCREEN_DOCUMENT']});
  if (message.action === 'enable') {
    const [tab] = await chrome.tabs.query({active:true,lastFocusedWindow:true});
    if (!tab?.url?.startsWith('https://open.spotify.com/')) throw new Error('Open Loopify from the toolbar on the Spotify web player tab.');
    if (!contexts.length) await chrome.offscreen.createDocument({
      url:'mixer.html', reasons:['USER_MEDIA'], justification:'Route Spotify tab audio through independent left and right output gains.'
    });
    try {
      output.streamId = await chrome.tabCapture.getMediaStreamId({targetTabId:tab.id});
      const result = await chrome.runtime.sendMessage(output);
      if (!result?.active) throw new Error(result?.error || 'Spotify tab audio could not be routed.');
      await chrome.storage.session.set({mixerTab:tab.id});
      return result;
    } catch (error) {
      if (!contexts.length) await chrome.offscreen.closeDocument();
      throw error;
    }
  }
  if (!contexts.length) return {active:false,left:100,right:100};
  const result = await chrome.runtime.sendMessage(output);
  if (message.action === 'disable') {
    await chrome.storage.session.remove('mixerTab');
    await chrome.offscreen.closeDocument();
  }
  return result;
}

function queueMixer(command) {
  const result = mixerQueue.then(command);
  mixerQueue = result.catch(() => {});
  return result;
}
chrome.tabs.onUpdated.addListener((id,change) => {
  if (change.status !== 'loading') return;
  queueMixer(async () => {
    if ((await chrome.storage.session.get('mixerTab')).mixerTab === id) await mixerCommand({action:'disable'});
  });
});
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg?.destination === 'audio-output') return;
  if (msg?.type === 'MIXER') {
    if (sender.url?.split('?')[0] !== chrome.runtime.getURL('popup.html')) return;
    queueMixer(() => mixerCommand(msg)).then(sendResponse, error => sendResponse({error:error.message}));
    return true;
  }
  (async () => {
    try {
      if (msg?.type === 'GET_AUTH_SETUP') {
        return sendResponse({ clientId: CLIENT_ID, redirectUri: chrome.identity.getRedirectURL('spotify_callback') });
      }
      if (msg?.type === 'START_AUTH' || msg?.type === 'GET_TOKEN') {
        const access_token = msg.type === 'START_AUTH'
          ? await queueAuth(startAuthInteractive)
          : await getAccessToken();
        return sendResponse({ ok: true, tokens: { access_token } });
      }
      if (msg?.type === 'CLEAR_TOKENS') {
        await queueAuth(() => chrome.storage.local.remove(['spotify_tokens', 'spotify_expires_at']));
        return sendResponse({ ok: true });
      }
      sendResponse({ ok: false, error: 'unknown message' });
    } catch (err) {
      console.error(err);
      sendResponse({ ok: false, error: err.message });
    }
  })();
  return true;
});
