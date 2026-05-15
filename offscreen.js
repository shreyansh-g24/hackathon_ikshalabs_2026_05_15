// Offscreen document: captures tab audio, accumulates Int16 PCM at 16 kHz,
// and every CHUNK_SECONDS wraps the buffer in a WAV header and POSTs it to
// the backend URL configured in the bundled .env.

const SAMPLE_RATE = 16000;

let audioContext = null;
let mediaStream = null;
let sourceNode = null;
let workletNode = null;

let backendUrl = null;
let chunkSamples = SAMPLE_RATE * 30; // overwritten on start
let callId = null;
let chunkIndex = 0;
let captureStartedAtMs = 0;
let chunkStartMs = 0;
let pendingChunks = []; // Array<Int16Array>
let pendingSamples = 0;

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.target !== 'offscreen') return;

  if (msg.type === 'START_CAPTURE') {
    startCapture(msg.streamId, msg.backendUrl, msg.chunkSeconds)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => {
        console.error('[offscreen] startCapture failed', err);
        sendResponse({ ok: false, error: err.message });
      });
    return true;
  }

  if (msg.type === 'STOP_CAPTURE') {
    stopCapture()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => {
        console.error('[offscreen] stopCapture failed', err);
        sendResponse({ ok: false, error: err.message });
      });
    return true;
  }
});

async function startCapture(streamId, backendUrlIn, chunkSeconds) {
  if (mediaStream) throw new Error('Capture already running.');

  backendUrl = backendUrlIn;
  chunkSamples = Math.max(1, Math.round(SAMPLE_RATE * (chunkSeconds || 30)));
  callId = crypto.randomUUID();
  chunkIndex = 0;
  captureStartedAtMs = Date.now();
  chunkStartMs = 0;
  pendingChunks = [];
  pendingSamples = 0;

  mediaStream = await navigator.mediaDevices.getUserMedia({
    audio: {
      mandatory: {
        chromeMediaSource: 'tab',
        chromeMediaSourceId: streamId,
      },
    },
    video: false,
  });

  audioContext = new AudioContext({ sampleRate: SAMPLE_RATE });
  await audioContext.audioWorklet.addModule('pcm_processor.js');

  sourceNode = audioContext.createMediaStreamSource(mediaStream);
  workletNode = new AudioWorkletNode(audioContext, 'pcm-processor');

  workletNode.port.onmessage = (event) => {
    onWorkletSamples(new Int16Array(event.data));
  };

  sourceNode.connect(workletNode);
  // Route to destination so the agent still hears the Meet call.
  sourceNode.connect(audioContext.destination);

  notifyStatus({ status: 'capturing' });
  console.log(`[offscreen] capture started call=${callId} chunkSamples=${chunkSamples}`);
}

function onWorkletSamples(samples) {
  pendingChunks.push(samples);
  pendingSamples += samples.length;

  while (pendingSamples >= chunkSamples) {
    flushNextChunk();
  }
}

function flushNextChunk() {
  const out = new Int16Array(chunkSamples);
  let offset = 0;
  while (offset < chunkSamples && pendingChunks.length > 0) {
    const head = pendingChunks[0];
    const need = chunkSamples - offset;
    if (head.length <= need) {
      out.set(head, offset);
      offset += head.length;
      pendingChunks.shift();
    } else {
      out.set(head.subarray(0, need), offset);
      pendingChunks[0] = head.subarray(need);
      offset += need;
    }
  }
  pendingSamples -= chunkSamples;

  const startMs = chunkStartMs;
  const endMs = startMs + Math.round((chunkSamples / SAMPLE_RATE) * 1000);
  chunkStartMs = endMs;

  const wav = buildWav(out, SAMPLE_RATE);
  postChunk(wav, {
    callId,
    index: chunkIndex++,
    startMs,
    endMs,
    isFinal: false,
  });
}

async function flushFinal() {
  let final = null;
  if (pendingSamples > 0) {
    final = new Int16Array(pendingSamples);
    let offset = 0;
    for (const c of pendingChunks) {
      final.set(c, offset);
      offset += c.length;
    }
  } else {
    final = new Int16Array(0);
  }
  pendingChunks = [];
  const drained = pendingSamples;
  pendingSamples = 0;

  const startMs = chunkStartMs;
  const endMs = startMs + Math.round((drained / SAMPLE_RATE) * 1000);
  chunkStartMs = endMs;

  const wav = buildWav(final, SAMPLE_RATE);
  await postChunk(wav, {
    callId,
    index: chunkIndex++,
    startMs,
    endMs,
    isFinal: true,
  });
}

async function postChunk(wavBuffer, { callId, index, startMs, endMs, isFinal }) {
  const headers = {
    'Content-Type': 'audio/wav',
    'X-Call-Id': callId,
    'X-Chunk-Index': String(index),
    'X-Chunk-Start-Ms': String(startMs),
    'X-Chunk-End-Ms': String(endMs),
  };
  if (isFinal) headers['X-Call-End'] = '1';

  try {
    const res = await fetch(backendUrl, {
      method: 'POST',
      headers,
      body: wavBuffer,
    });
    if (!res.ok) {
      console.error(`[offscreen] chunk ${index} upload failed: HTTP ${res.status}`);
      notifyStatus({ status: 'error' });
      return;
    }
    console.log(`[offscreen] chunk ${index} uploaded (${wavBuffer.byteLength} bytes)`);
    chrome.runtime.sendMessage({ type: 'UPLOAD_COUNT', delta: 1 }).catch(() => {});
    notifyStatus({ status: 'streaming' });
  } catch (err) {
    console.error('[offscreen] upload error', err);
    notifyStatus({ status: 'error' });
  }
}

async function stopCapture() {
  if (workletNode) {
    workletNode.port.onmessage = null;
    try { workletNode.disconnect(); } catch (_) {}
    workletNode = null;
  }
  if (sourceNode) {
    try { sourceNode.disconnect(); } catch (_) {}
    sourceNode = null;
  }
  if (audioContext) {
    try { await audioContext.close(); } catch (_) {}
    audioContext = null;
  }
  if (mediaStream) {
    for (const t of mediaStream.getTracks()) t.stop();
    mediaStream = null;
  }

  if (callId) {
    try {
      await flushFinal();
    } catch (err) {
      console.error('[offscreen] final flush failed', err);
    }
  }

  backendUrl = null;
  callId = null;
  notifyStatus({ status: 'idle' });
}

function notifyStatus(patch) {
  chrome.runtime.sendMessage({ type: 'STATUS_UPDATE', patch }).catch(() => {});
}

// --- WAV header construction ---------------------------------------------
// 16 kHz, mono, signed 16-bit PCM. 44-byte canonical RIFF/WAVE header.
function buildWav(int16Samples, sampleRate) {
  const numSamples = int16Samples.length;
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');

  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true);              // fmt chunk size
  view.setUint16(20, 1, true);               // PCM
  view.setUint16(22, 1, true);               // mono
  view.setUint32(24, sampleRate, true);      // sample rate
  view.setUint32(28, sampleRate * 2, true);  // byte rate (rate * blockAlign)
  view.setUint16(32, 2, true);               // block align
  view.setUint16(34, 16, true);              // bits per sample

  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  new Int16Array(buffer, 44).set(int16Samples);
  return buffer;
}

function writeAscii(view, offset, str) {
  for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
}
