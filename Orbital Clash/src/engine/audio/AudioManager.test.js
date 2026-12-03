import test from 'node:test';
import assert from 'node:assert/strict';

import { audioManager } from './AudioManager.js';

// Records every scheduled oscillator call so the timing and pitch can be checked.
class RecordingAudioContext {
  constructor() {
    this.destination = {};
    this.currentTime = 0;
    this.state = 'running';
    this.sampleRate = 44100;
    this.oscillators = [];
  }
  createGain() { return { connect() { }, gain: recordingParam() }; }
  createOscillator() {
    const osc = {
      connect() { },
      start() { },
      stop: time => { osc.stopAt = time; },
      frequency: recordingParam(),
      detune: recordingParam(),
      type: '',
    };
    this.oscillators.push(osc);
    return osc;
  }
  createBiquadFilter() { return { connect() { }, frequency: recordingParam(), Q: recordingParam(), type: '' }; }
  createBufferSource() { return { connect() { }, start() { }, stop() { }, buffer: null, playbackRate: recordingParam() }; }
  createBuffer(channels, length) { return { getChannelData: () => new Float32Array(length) }; }
  createChannelMerger() { return { connect() { } }; }
  resume() { return Promise.resolve(); }
  suspend() { return Promise.resolve(); }
}

function recordingParam() {
  const param = { value: 0, ramps: [] };
  param.setValueAtTime = () => { };
  param.setTargetAtTime = () => { };
  param.cancelScheduledValues = () => { };
  param.linearRampToValueAtTime = () => { };
  param.exponentialRampToValueAtTime = (value, time) => { param.ramps.push({ value, time }); };
  return param;
}

globalThis.window = { AudioContext: RecordingAudioContext };

// Plays a death sound and returns the oscillator carrying its descending sweep to `targetHz`.
// The real-time death throttle is cleared so back-to-back calls both play. The explosion
// layer also creates oscillators, so the position in the list isn't reliable.
function deathSweepAt(speed, targetHz) {
  audioManager.setSfxSpeed(speed);
  audioManager.lastStatusSfx = {};
  audioManager.ensureContext();
  const ctx = audioManager.ctx;
  const before = ctx.oscillators.length;
  audioManager.playDeathSfx();
  return ctx.oscillators.slice(before).find(osc => osc.frequency.ramps.some(r => r.value === targetHz));
}

test('battle speed scales sound effect pitch and timing together', () => {
  try {
    const normal = deathSweepAt(1, 70);
    const fast = deathSweepAt(3, 210);
    assert.ok(normal, 'death sweep ends at 70 Hz at normal speed');
    assert.ok(fast, 'death sweep ends at 210 Hz at 3x');

    const normalRamp = normal.frequency.ramps.find(r => r.value === 70);
    const fastRamp = fast.frequency.ramps.find(r => r.value === 210);
    assert.ok(Math.abs(fastRamp.time - normalRamp.time / 3) < 1e-9);
    assert.ok(Math.abs(fast.stopAt - normal.stopAt / 3) < 1e-9);
  } finally {
    audioManager.setSfxSpeed(1);
  }
});

test('a non-positive battle speed falls back to normal sound speed', () => {
  try {
    assert.ok(deathSweepAt(0, 70), 'sweep stays at 70 Hz when the speed is 0');
  } finally {
    audioManager.setSfxSpeed(1);
  }
});
