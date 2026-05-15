const actionBtn = document.getElementById('action');
const statusText = document.getElementById('statusText');
const dot = document.getElementById('dot');
const backendEl = document.getElementById('backend');
const chunkSecEl = document.getElementById('chunkSec');
const counterEl = document.getElementById('counter');

const STATUS_LABEL = {
  idle: 'Idle',
  capturing: 'Capturing (buffering)…',
  streaming: 'Capturing & uploading',
  error: 'Error — see service worker console',
};

function renderConfig(config) {
  backendEl.textContent = config?.BACKEND_URL || '(not set)';
  chunkSecEl.textContent = config?.CHUNK_SECONDS || '–';
}

function renderState(state) {
  const status = state?.status || 'idle';
  statusText.textContent = STATUS_LABEL[status] || status;

  dot.className = 'dot';
  if (status === 'streaming') dot.classList.add('active');
  else if (status === 'capturing') dot.classList.add('connecting');
  else if (status === 'error') dot.classList.add('error');

  const stopped = status === 'idle' || status === 'error';
  if (stopped) {
    actionBtn.textContent = 'Start Capture';
    actionBtn.className = 'start';
    actionBtn.dataset.action = 'start';
  } else {
    actionBtn.textContent = 'Stop Capture';
    actionBtn.className = 'stop';
    actionBtn.dataset.action = 'stop';
  }

  if (state?.uploaded != null) {
    counterEl.textContent = `${state.uploaded} chunk${state.uploaded === 1 ? '' : 's'} uploaded`;
  } else {
    counterEl.textContent = '';
  }
}

async function refresh() {
  const [state, config] = await Promise.all([
    chrome.runtime.sendMessage({ type: 'GET_STATUS' }),
    chrome.runtime.sendMessage({ type: 'GET_CONFIG' }),
  ]);
  renderConfig(config);
  renderState(state);
}

actionBtn.addEventListener('click', async () => {
  actionBtn.disabled = true;
  try {
    if (actionBtn.dataset.action === 'start') {
      const res = await chrome.runtime.sendMessage({ type: 'START' });
      if (!res?.ok) {
        statusText.textContent = res?.error || 'Failed to start';
        dot.className = 'dot error';
        return;
      }
    } else {
      await chrome.runtime.sendMessage({ type: 'STOP' });
    }
    await refresh();
  } finally {
    actionBtn.disabled = false;
  }
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'STATUS_BROADCAST') renderState(msg.state);
});

refresh();
