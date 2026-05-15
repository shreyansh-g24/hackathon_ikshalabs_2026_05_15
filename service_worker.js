const OFFSCREEN_PATH = 'offscreen.html';
const STATE_KEY = 'callAssistState';

async function getOffscreenContexts() {
  return chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
}

async function ensureOffscreen() {
  const contexts = await getOffscreenContexts();
  if (contexts.length > 0) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: ['USER_MEDIA'],
    justification: 'Capture Google Meet tab audio for WAV upload.',
  });
}

async function closeOffscreen() {
  const contexts = await getOffscreenContexts();
  if (contexts.length === 0) return;
  await chrome.offscreen.closeDocument();
}

async function setState(next) {
  const prev = await getState();
  const merged = { ...prev, ...next };
  await chrome.storage.session.set({ [STATE_KEY]: merged });
  chrome.runtime.sendMessage({ type: 'STATUS_BROADCAST', state: merged }).catch(() => {});
  return merged;
}

async function getState() {
  const { [STATE_KEY]: state } = await chrome.storage.session.get(STATE_KEY);
  return state || { status: 'idle', uploaded: 0 };
}

// Read & parse the bundled .env. Cached per service-worker lifetime.
let cachedConfig = null;
async function loadConfig() {
  if (cachedConfig) return cachedConfig;
  const url = chrome.runtime.getURL('.env');
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not read bundled .env (${res.status}).`);
  const text = await res.text();
  cachedConfig = parseEnv(text);
  return cachedConfig;
}

function parseEnv(text) {
  const out = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

async function handleStart() {
  const config = await loadConfig();
  const backendUrl = (config.BACKEND_URL || '').trim();
  if (!backendUrl || !/^https?:\/\//.test(backendUrl)) {
    throw new Error('BACKEND_URL in .env must start with http:// or https://');
  }
  const chunkSeconds = Number(config.CHUNK_SECONDS) || 30;

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab) throw new Error('No active tab.');

  await ensureOffscreen();
  await setState({ status: 'capturing', uploaded: 0, tabId: tab.id });

  const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });

  const response = await chrome.runtime.sendMessage({
    target: 'offscreen',
    type: 'START_CAPTURE',
    streamId,
    backendUrl,
    chunkSeconds,
  });

  if (!response?.ok) {
    await closeOffscreen();
    await setState({ status: 'idle' });
    throw new Error(response?.error || 'Offscreen failed to start capture.');
  }
  return { ok: true };
}

async function handleStop() {
  try {
    await chrome.runtime.sendMessage({ target: 'offscreen', type: 'STOP_CAPTURE' });
  } catch (_) {
    // Offscreen may already be gone.
  }
  await closeOffscreen();
  await setState({ status: 'idle' });
  return { ok: true };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target === 'offscreen') return;

  if (msg?.type === 'START') {
    handleStart()
      .then((r) => sendResponse(r))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
  if (msg?.type === 'STOP') {
    handleStop()
      .then((r) => sendResponse(r))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
  if (msg?.type === 'GET_STATUS') {
    getState().then((state) => sendResponse(state));
    return true;
  }
  if (msg?.type === 'GET_CONFIG') {
    loadConfig()
      .then((cfg) => sendResponse(cfg))
      .catch(() => sendResponse({}));
    return true;
  }
  if (msg?.type === 'STATUS_UPDATE') {
    setState(msg.patch || { status: msg.status });
    sendResponse({ ok: true });
    return;
  }
  if (msg?.type === 'UPLOAD_COUNT') {
    getState().then((state) =>
      setState({ uploaded: (state.uploaded || 0) + (msg.delta || 1) }),
    );
    sendResponse({ ok: true });
    return;
  }
});

chrome.runtime.onStartup.addListener(async () => {
  const contexts = await getOffscreenContexts();
  if (contexts.length === 0) await setState({ status: 'idle', uploaded: 0 });
});
