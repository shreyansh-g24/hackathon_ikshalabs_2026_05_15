// AudioWorkletProcessor: buffer Float32 samples until ~200 ms have arrived,
// then convert to signed 16-bit PCM and post the buffer to the main thread.
// The AudioContext is set to 16 kHz so the input is already at the rate the
// backend / AssemblyAI expects — no extra resampling here.

const TARGET_SAMPLES = 3200; // 200 ms @ 16 kHz mono

class PCMProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = new Float32Array(TARGET_SAMPLES);
    this._offset = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || input.length === 0) return true;
    const channel = input[0];
    if (!channel) return true;

    let i = 0;
    while (i < channel.length) {
      const room = TARGET_SAMPLES - this._offset;
      const take = Math.min(room, channel.length - i);
      this._buffer.set(channel.subarray(i, i + take), this._offset);
      this._offset += take;
      i += take;

      if (this._offset === TARGET_SAMPLES) {
        const pcm = new Int16Array(TARGET_SAMPLES);
        for (let j = 0; j < TARGET_SAMPLES; j++) {
          const s = Math.max(-1, Math.min(1, this._buffer[j]));
          pcm[j] = s < 0 ? s * 0x8000 : s * 0x7fff;
        }
        this.port.postMessage(pcm.buffer, [pcm.buffer]);
        this._offset = 0;
      }
    }
    return true;
  }
}

registerProcessor('pcm-processor', PCMProcessor);
