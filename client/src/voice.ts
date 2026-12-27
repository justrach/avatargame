// A single, explicitly requested utterance. Never change providers after a
// permission or network failure: consent only covers the service shown.
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  abort(): void;
}

type Recognizer = new () => Recognition;
function browserRecognizer() {
  const api = globalThis as { SpeechRecognition?: Recognizer; webkitSpeechRecognition?: Recognizer };
  return api.SpeechRecognition ?? api.webkitSpeechRecognition;
}

export function voiceProvider(): 'AssemblyAI' | 'Browser' | null {
  if (!globalThis.isSecureContext) return null;
  if (import.meta.env.VITE_VOICE_PROVIDER === 'assemblyai') {
    return typeof navigator?.mediaDevices?.getUserMedia === 'function' && typeof AudioContext === 'function' &&
      typeof AudioWorkletNode === 'function' && typeof WebSocket === 'function' ? 'AssemblyAI' : null;
  }
  return browserRecognizer() ? 'Browser' : null;
}

const silence = 'No command heard. Try again or tap an element.';
const denied = 'Microphone access was denied. You can still tap an element.';
const unavailable = 'Voice is unavailable. Tap an element instead.';

export function listenOnce(signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const provider = voiceProvider();
    if (signal.aborted) return reject(new DOMException('Cancelled', 'AbortError'));
    if (!provider) return reject(new Error(unavailable));

    const session = new AbortController();
    const timer = setTimeout(() => fail(silence), 6000);
    const cancel = () => finish('', new DOMException('Cancelled', 'AbortError'));
    const onVisibility = () => { if (document.hidden) cancel(); };
    const finish = (text: string, error?: Error) => {
      if (session.signal.aborted) return;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      document.removeEventListener('visibilitychange', onVisibility);
      session.abort();
      if (text.trim()) resolve(text.trim());
      else reject(error ?? new Error(silence));
    };
    const fail = (message: string) => finish('', new Error(message));
    signal.addEventListener('abort', cancel);
    document.addEventListener('visibilitychange', onVisibility);
    if (document.hidden) return cancel();

    if (provider === 'AssemblyAI') {
      void stream(session.signal, finish, fail).catch(error => fail(error?.name === 'NotAllowedError' ? denied : unavailable));
      return;
    }
    try {
      const Engine = browserRecognizer()!;
      const mic = new Engine();
      mic.lang = 'en-US';
      mic.continuous = mic.interimResults = false;
      mic.onresult = ({ results }) => {
        for (const result of Array.from(results)) if (result.isFinal) return finish(result[0].transcript);
      };
      mic.onerror = ({ error }) => fail(error === 'not-allowed' || error === 'service-not-allowed' ? denied
        : error === 'no-speech' ? silence : unavailable);
      mic.onend = () => fail(silence);
      session.signal.addEventListener('abort', () => {
        mic.onend = mic.onresult = mic.onerror = null;
        mic.abort();
      });
      mic.start(); // Synchronous with the button press on browsers requiring a user gesture.
    } catch { fail(unavailable); }
  });
}

// The worklet has no output. Package 80 ms of mono audio as little-endian PCM16.
const processor = `
registerProcessor('wick-voice', class extends AudioWorkletProcessor {
  packet = new DataView(new ArrayBuffer(2560));
  offset = 0;
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel) for (const x of channel) {
      this.packet.setInt16(this.offset, Math.max(-32768, Math.min(32767, x * 32768)), true);
      this.offset += 2;
      if (this.offset === this.packet.byteLength) {
        this.port.postMessage(this.packet.buffer, [this.packet.buffer]);
        this.packet = new DataView(new ArrayBuffer(2560));
        this.offset = 0;
      }
    }
    return true;
  }
});`;

async function stream(signal: AbortSignal, finish: (text: string) => void, fail: (message: string) => void) {
  const context = new AudioContext({ sampleRate: 16000 });
  signal.addEventListener('abort', () => { void context.close().catch(() => {}); });
  const url = URL.createObjectURL(new Blob([processor], { type: 'text/javascript' }));
  signal.addEventListener('abort', () => URL.revokeObjectURL(url));
  // Request permission synchronously, but never start a billed session until
  // the microphone and encoder are ready. A late grant must release its tracks.
  const capture = navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true } }).then(mic => {
    const stop = () => mic.getTracks().forEach(t => t.stop());
    if (signal.aborted) stop();
    else {
      signal.addEventListener('abort', stop);
      for (const track of mic.getTracks()) track.addEventListener('ended', () => fail(unavailable));
    }
    return mic;
  });
  const [mic] = await Promise.all([capture, context.resume(), context.audioWorklet.addModule(url)]);
  if (signal.aborted) return;
  const source = context.createMediaStreamSource(mic);
  const encoder = new AudioWorkletNode(context, 'wick-voice', { numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit' });
  let ws: WebSocket | undefined;
  let ready = false;
  const queue: ArrayBuffer[] = [];
  signal.addEventListener('abort', () => {
    source.disconnect();
    encoder.port.close();
    queue.length = 0;
    if (!ws) return;
    ws.onmessage = ws.onclose = ws.onerror = null;
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'Terminate' }));
    ws.close();
  });
  encoder.onprocessorerror = () => fail(unavailable);
  encoder.port.onmessage = ({ data }: MessageEvent<ArrayBuffer>) => {
    if (signal.aborted) return;
    if (ready && ws?.readyState === WebSocket.OPEN) ws.send(data);
    else queue.push(data); // Keep the opening syllable during connection setup.
  };
  source.connect(encoder);

  const result = await fetch('/api/voice-token', {
    method: 'POST', headers: { 'X-Wickwild-Voice': '1' }, signal, redirect: 'error', cache: 'no-store',
  });
  if (!result.ok) return fail(unavailable);
  const { token } = await result.json();
  if (signal.aborted) return;
  if (typeof token !== 'string' || !token) return fail(unavailable);
  const params = new URLSearchParams({
    token, speech_model: 'assemblyai-stt-3-7-realtime-agent', encoding: 'pcm_s16le', sample_rate: String(context.sampleRate),
  });
  const socket = ws = new WebSocket('wss://streaming.assemblyai.com/v3/ws?' + params);
  socket.onclose = socket.onerror = () => fail(unavailable);
  socket.onmessage = ({ data }) => {
    try {
      const message = JSON.parse(data);
      if (message.type === 'Begin') {
        ready = true;
        for (const chunk of queue) socket.send(chunk);
        queue.length = 0;
      } else if (message.type === 'Turn' && message.end_of_turn === true && typeof message.transcript === 'string') {
        finish(message.transcript);
      } else if (message.type === 'Termination' || message.error) fail(unavailable);
    } catch { fail(unavailable); }
  };
}
