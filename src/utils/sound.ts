type CueType = 'dawn' | 'speech' | 'vote' | 'exile' | 'night' | 'victory';

let audioCtx: AudioContext | null = null;
let unlocked = false;

if (typeof window !== 'undefined') {
  const unlock = () => {
    unlocked = true;
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
  };
  window.addEventListener('pointerdown', unlock, { once: true, passive: true });
  window.addEventListener('keydown', unlock, { once: true, passive: true });
}

function getContext(): AudioContext | null {
  if (typeof window === 'undefined' || !unlocked) return null;
  if (!audioCtx) {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      audioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playCue(cue: CueType, muted: boolean): void {
  if (muted) return;
  const ctx = getContext();
  if (!ctx) return;

  const now = ctx.currentTime;

  const tone = (
    freq: number,
    duration: number,
    type: OscillatorType,
    gainPeak: number,
    delay = 0
  ) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now + delay);
    gain.gain.setValueAtTime(0.0001, now + delay);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + delay + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + delay);
    osc.stop(now + delay + duration + 0.03);
  };

  if (cue === 'dawn') {
    tone(523.25, 0.55, 'sine', 0.055, 0);
    tone(659.25, 0.7, 'sine', 0.04, 0.14);
  } else if (cue === 'speech') {
    tone(392 + Math.random() * 22, 0.08, 'triangle', 0.025, 0);
  } else if (cue === 'vote') {
    tone(196, 0.16, 'triangle', 0.05, 0);
  } else if (cue === 'exile') {
    tone(146.83, 0.55, 'sawtooth', 0.022, 0);
    tone(110, 0.75, 'triangle', 0.045, 0.08);
  } else if (cue === 'night') {
    tone(220, 0.6, 'sine', 0.032, 0);
    tone(261.63, 0.7, 'sine', 0.025, 0.15);
  } else if (cue === 'victory') {
    tone(392.0, 0.4, 'sine', 0.045, 0);
    tone(493.88, 0.45, 'sine', 0.045, 0.14);
    tone(587.33, 0.65, 'sine', 0.05, 0.28);
  }
}
