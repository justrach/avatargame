import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { listenOnce, voiceProvider } from '../client/src/voice.ts';

const event = (text: string, isFinal: boolean) => ({ results: [{ isFinal, 0: { transcript: text } }] });
class BrowserSpeech {
  static latest: BrowserSpeech;
  constructor() { BrowserSpeech.latest = this; }
  start = vi.fn();
  abort = vi.fn();
  onresult?: (value: ReturnType<typeof event>) => void;
  onerror?: (value: { error: string }) => void;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('VITE_VOICE_PROVIDER', '');
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }));
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('webkitSpeechRecognition', BrowserSpeech);
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test('browser listener starts on the gesture, ignores partial text, and stops after one turn', async () => {
  expect(voiceProvider()).toBe('Browser');
  const reply = listenOnce(new AbortController().signal);
  const mic = BrowserSpeech.latest;
  expect(mic.start).toHaveBeenCalledOnce();
  mic.onresult!(event('Em', false));
  expect(mic.abort).not.toHaveBeenCalled();
  mic.onresult!(event(' Ember ', true));
  expect(await reply).toBe('Ember');
  expect(mic.abort).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
  expect(fetch).not.toHaveBeenCalled();
});

test('browser errors, timeout, leaving the page and cancellation all release speech', async () => {
  const control = new AbortController();
  const denied = listenOnce(control.signal);
  BrowserSpeech.latest.onerror!({ error: 'not-allowed' });
  await expect(denied).rejects.toThrow('denied');
  expect(BrowserSpeech.latest.abort).toHaveBeenCalledOnce();
  const late = listenOnce(control.signal);
  vi.advanceTimersByTime(6000);
  await expect(late).rejects.toThrow('No command');
  expect(BrowserSpeech.latest.abort).toHaveBeenCalledOnce();
  const hidden = listenOnce(control.signal);
  Object.assign(document, { hidden: true });
  document.dispatchEvent(new Event('visibilitychange'));
  await expect(hidden).rejects.toMatchObject({ name: 'AbortError' });
  expect(BrowserSpeech.latest.abort).toHaveBeenCalledOnce();
  control.abort();
  await expect(listenOnce(control.signal)).rejects.toMatchObject({ name: 'AbortError' });
});

test('insecure contexts and unavailable configured services never switch providers', async () => {
  vi.stubGlobal('isSecureContext', false);
  expect(voiceProvider()).toBeNull();
  vi.stubGlobal('isSecureContext', true);
  vi.stubEnv('VITE_VOICE_PROVIDER', 'assemblyai');
  expect(voiceProvider()).toBeNull();
  await expect(listenOnce(new AbortController().signal)).rejects.toThrow('unavailable');
  expect(fetch).not.toHaveBeenCalled();
});

function assembly() {
  vi.stubEnv('VITE_VOICE_PROVIDER', 'assemblyai');
  const track = Object.assign(new EventTarget(), { stop: vi.fn() });
  const mic = { getTracks: () => [track] };
  const getUserMedia = vi.fn(async () => mic);
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  const source = { connect: vi.fn(), disconnect: vi.fn() };
  const audio = {
    audioWorklet: { addModule: vi.fn(async () => {}) },
    sampleRate: 16000, createMediaStreamSource: () => source,
    resume: vi.fn(async () => {}), close: vi.fn(async () => {}),
  };
  const port = { close: vi.fn(), onmessage: (_: { data: ArrayBuffer }) => {} };
  vi.stubGlobal('AudioContext', class { constructor() { return audio; } });
  vi.stubGlobal('AudioWorkletNode', class { constructor() { return { port }; } });
  const socket = { readyState: 1, send: vi.fn(), close: vi.fn(), onmessage: (_: {data: string}) => {} };
  const dial = vi.fn();
  vi.stubGlobal('WebSocket', class {
    static OPEN = 1;
    constructor(url: string) { dial(url); return socket; }
  });
  vi.mocked(fetch).mockResolvedValue(Response.json({ token: 'short-lived-test' }));
  const message = (m: object) => socket.onmessage({ data: JSON.stringify(m) });
  return { track, source, audio, port, socket, dial, message, mic, getUserMedia };
}

test('AssemblyAI only sends audio after Begin, then terminates on the first final turn', async () => {
  const { audio, track, port, socket, dial, message } = assembly();
  expect(voiceProvider()).toBe('AssemblyAI');
  const reply = listenOnce(new AbortController().signal);
  await vi.advanceTimersByTimeAsync(0);
  expect(fetch).toHaveBeenCalledWith('/api/voice-token', expect.objectContaining({
    method: 'POST', headers: { 'X-Wickwild-Voice': '1' }, redirect: 'error',
  }));
  const url = new URL(dial.mock.calls[0][0]);
  expect(url.origin + url.pathname).toBe('wss://streaming.assemblyai.com/v3/ws');
  expect(url.searchParams.get('token')).toBe('short-lived-test');
  expect(url.searchParams.get('sample_rate')).toBe('16000');
  const first = new ArrayBuffer(2560);
  port.onmessage({ data: first });
  expect(socket.send).not.toHaveBeenCalled();
  message({ type: 'Begin' });
  expect(socket.send).toHaveBeenCalledWith(first);
  message({ type: 'Turn', transcript: 'Ti', end_of_turn: false });
  expect(socket.close).not.toHaveBeenCalled();
  message({ type: 'Turn', transcript: 'Tide', end_of_turn: true });
  expect(await reply).toBe('Tide');
  expect(socket.send).toHaveBeenLastCalledWith('{"type":"Terminate"}');
  for (const stop of [socket.close, track.stop, audio.close, port.close]) expect(stop).toHaveBeenCalledOnce();
  port.onmessage({ data: first });
  expect(socket.send).toHaveBeenCalledTimes(2);
});

test('a cancelled stream terminates immediately and a delayed permission grant never opens a socket', async () => {
  const { mic, track, getUserMedia, dial, socket } = assembly();
  const control = new AbortController();
  const command = listenOnce(control.signal);
  await vi.advanceTimersByTimeAsync(0);
  control.abort();
  await expect(command).rejects.toMatchObject({ name: 'AbortError' });
  expect(socket.send).toHaveBeenLastCalledWith('{"type":"Terminate"}');
  expect(track.stop).toHaveBeenCalledOnce();
  let grant!: (m: typeof mic) => void;
  getUserMedia.mockReturnValueOnce(new Promise(resolve => { grant = resolve; }));
  const late = listenOnce(new AbortController().signal);
  vi.advanceTimersByTime(6000);
  await expect(late).rejects.toThrow('No command');
  grant(mic);
  await vi.advanceTimersByTimeAsync(0);
  expect(track.stop).toHaveBeenCalledTimes(2);
  expect(dial).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledOnce();
});

test('broker failure cleans up the input, without opening a streaming session', async () => {
  const { track, source, port, dial } = assembly();
  vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 503 }));
  await expect(listenOnce(new AbortController().signal)).rejects.toThrow('unavailable');
  expect(dial).not.toHaveBeenCalled();
  for (const stop of [source.disconnect, port.close, track.stop]) expect(stop).toHaveBeenCalledOnce();
});
