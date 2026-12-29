import { setting } from '../shared/browser-memory';

export const soundSetting = setting('notices.sound', ['on', 'off'], 'off');

/** Of several that come at once, and of several tabs, one is heard. */
const quietMs = 1_500;
const lastKey = 'eng.notices.sounded';

let context: AudioContext | undefined;

/** Browsers let a page sound only after the user pressed something in it. */
export function readySound(then: () => void = () => {}): void {
  if (soundSetting.read() === 'off') return;
  context ??= new AudioContext();
  // It is refused when the press did not count, and then a later one does it.
  context.resume().then(then, () => {});
}

export function playSound(): void {
  if (soundSetting.read() === 'off' || context?.state !== 'running') return;
  const now = Date.now();
  if (now - Number(localStorage.getItem(lastKey)) < quietMs) return;
  localStorage.setItem(lastKey, String(now));
  for (const [index, pitch] of [659, 880].entries()) {
    const at = context.currentTime + index * 0.12;
    const tone = new OscillatorNode(context, { frequency: pitch });
    const volume = new GainNode(context, { gain: 0 });
    volume.gain.setValueAtTime(0, at);
    volume.gain.linearRampToValueAtTime(0.12, at + 0.01);
    volume.gain.exponentialRampToValueAtTime(0.001, at + 0.35);
    tone.connect(volume).connect(context.destination);
    tone.start(at);
    tone.stop(at + 0.4);
  }
}
