// Soundtrack and tape noises, all generated here: there are no audio files.
// The music is rendered once into a buffer, so it can behave like tape:
// it slows to a halt on pause and runs backwards at speed on rewind.

const RATE = 32000;
const BEAT = 60 / 118;
const BAR = 4 * BEAT;
const TAIL = 2;
const VOLUME = 0.6;
const hertz = (midi) => 440 * 2 ** ((midi - 69) / 12);

// An original synth-funk tune, in the spirit of 80s detective films: a groove that builds up,
// a short riff, and a wide middle part. Notes are MIDI numbers, times are in beats.
const CHORDS = {
  Dm: [38, [57, 62, 65, 69]], Bb: [34, [58, 62, 65, 70]], C: [36, [55, 60, 64, 67]],
  Gm: [43, [58, 62, 67, 70]], A: [33, [57, 61, 64, 69]],
};
const PART = 8;
const SONG = [
  "Dm", "Dm", "Bb", "C", "Dm", "Dm", "Bb", "C",
  "Dm", "Dm", "Bb", "C", "Dm", "Dm", "Bb", "C",
  "Gm", "Gm", "Dm", "Dm", "Bb", "C", "A", "A",
];
/** One list per bar: [start, length, note]. */
const RIFF = [
  [[0, 0.25, 74], [0.5, 0.25, 77], [0.75, 0.25, 76], [1.25, 0.25, 72], [1.75, 0.5, 74], [2.5, 0.25, 69], [2.75, 0.25, 72], [3.25, 0.5, 74]],
  [[0, 0.25, 74], [0.5, 0.25, 77], [0.75, 0.25, 79], [1.25, 0.25, 81], [1.75, 0.75, 79], [3, 0.25, 77], [3.5, 0.25, 76]],
  [[0, 0.25, 74], [0.5, 0.25, 77], [0.75, 0.25, 76], [1.25, 0.25, 72], [1.75, 0.5, 74], [2.5, 0.25, 70], [2.75, 0.25, 72], [3.25, 0.5, 77]],
  [[0, 0.5, 76], [0.75, 0.5, 72], [1.5, 0.5, 67], [2.25, 0.25, 72], [2.5, 0.25, 74], [3, 0.75, 76]],
];
const MIDDLE = [
  [[0, 1.5, 82], [1.5, 0.5, 81], [2, 2, 79]], [[0, 3, 74]], [[0, 1.5, 81], [1.5, 0.5, 79], [2, 2, 77]], [[0, 3, 74]],
  [[0, 1, 77], [1, 1, 79], [2, 2, 82]], [[0, 1, 79], [1, 1, 76], [2, 2, 72]], [[0, 2, 73], [2, 2, 76]], [[0, 3, 81]],
];
/** Bass: [start, length, semitones above the root]. */
const GROOVE = [[0, 0.4, 0], [0.75, 0.2, 0], [1, 0.2, 12], [1.75, 0.2, 10], [2, 0.2, 12], [2.5, 0.4, 0], [3.25, 0.2, 7], [3.5, 0.4, 10]];
export const LOOP = SONG.length * BAR;

/** Random samples. `shape` sets the volume over time, from 0 to 1. */
function noise(ctx, seconds, shape = () => 1, channels = 1) {
  const buffer = ctx.createBuffer(channels, Math.ceil(seconds * ctx.sampleRate), ctx.sampleRate);
  for (let c = 0; c < channels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * shape(i / data.length);
  }
  return buffer;
}

/** One note or drum hit: source, filter, and a volume curve of attack, hold and release. */
function hit(ctx, out, { at, length, gain, attack = 0.004, hold = 0, wave, freq, toFreq, detune = 0, buffer, filter = "lowpass", cutoff = 8000, toCutoff, q = 0.7, pan = 0, vibrato = 0 }) {
  const source = buffer ? ctx.createBufferSource() : ctx.createOscillator();
  const end = at + length;
  if (buffer) {
    source.buffer = buffer;
    source.loop = true;
  } else {
    source.type = wave;
    source.detune.value = detune;
    source.frequency.setValueAtTime(freq, at);
    if (toFreq) source.frequency.exponentialRampToValueAtTime(toFreq, end);
    if (vibrato) {
      const lfo = ctx.createOscillator(), depth = ctx.createGain();
      lfo.frequency.value = 5.5;
      depth.gain.setValueAtTime(0, at + 0.2);
      depth.gain.linearRampToValueAtTime(vibrato, at + 0.6);
      lfo.connect(depth).connect(source.detune);
      lfo.start(at);
      lfo.stop(end + 0.02);
    }
  }
  const tone = ctx.createBiquadFilter();
  tone.type = filter;
  tone.Q.value = q;
  tone.frequency.setValueAtTime(cutoff, at);
  if (toCutoff) tone.frequency.exponentialRampToValueAtTime(toCutoff, end);
  const level = ctx.createGain();
  level.gain.setValueAtTime(0, at);
  level.gain.linearRampToValueAtTime(gain, at + attack);
  if (hold) level.gain.setValueAtTime(gain, at + attack + hold);
  level.gain.exponentialRampToValueAtTime(0.0001, end);
  const side = ctx.createStereoPanner();
  side.pan.value = pan;
  source.connect(tone).connect(level).connect(side).connect(out);
  source.start(at);
  source.stop(end + 0.02);
}

/** The glassy electric piano of the time: one sine bending another. */
function bell(ctx, out, { at, length, gain, midi, pan = 0 }) {
  const carrier = ctx.createOscillator(), bender = ctx.createOscillator(), bend = ctx.createGain();
  const freq = hertz(midi);
  carrier.frequency.value = freq;
  bender.frequency.value = freq * 7;
  bend.gain.setValueAtTime(freq * 1.6, at);
  bend.gain.exponentialRampToValueAtTime(freq * 0.05, at + 0.35);
  bender.connect(bend).connect(carrier.frequency);
  const level = ctx.createGain(), side = ctx.createStereoPanner();
  level.gain.setValueAtTime(0, at);
  level.gain.linearRampToValueAtTime(gain, at + 0.004);
  level.gain.exponentialRampToValueAtTime(0.0001, at + length);
  side.pan.value = pan;
  carrier.connect(level).connect(side).connect(out);
  for (const osc of [carrier, bender]) {
    osc.start(at);
    osc.stop(at + length + 0.02);
  }
}

/** Renders a few bars, plus a tail for the notes and reverb still ringing. */
function renderBars(first, count) {
  const ctx = new OfflineAudioContext(2, Math.ceil((count * BAR + TAIL) * RATE), RATE);
  const out = ctx.destination;

  const effect = (buffer, amount) => {
    const send = ctx.createConvolver(), level = ctx.createGain();
    send.buffer = buffer;
    level.gain.value = amount;
    send.connect(level).connect(out);
    return send;
  };
  const hall = effect(noise(ctx, 1.6, (t) => (1 - t) ** 3, 2), 0.35);
  // The snare's reverb is cut off abruptly: the "gated" sound.
  const gate = effect(noise(ctx, 0.24, (t) => 1 - 0.35 * t, 2), 0.34);
  const wet = ctx.createGain();
  wet.connect(out);
  wet.connect(hall);
  const drum = ctx.createGain();
  drum.connect(out);
  const snare = ctx.createGain();
  const dull = ctx.createBiquadFilter();
  dull.frequency.value = 2600;
  snare.connect(out);
  snare.connect(dull).connect(gate);
  const grain = noise(ctx, 1);
  const kick = (at) => hit(ctx, drum, { at, length: 0.26, gain: 0.5, wave: "sine", freq: 165, toFreq: 44 });
  const crack = (at) => {
    hit(ctx, snare, { at, length: 0.16, gain: 0.34, wave: "triangle", freq: 235, toFreq: 160 });
    hit(ctx, snare, { at, length: 0.1, gain: 0.12, buffer: grain, filter: "bandpass", cutoff: 2200 });
  };
  // Clashing square waves, so the hi-hat rings instead of hissing
  const hat = (at, length = 0.05) => {
    for (const freq of [4210, 5430]) hit(ctx, drum, { at, length, gain: 0.025, wave: "square", freq, filter: "highpass", cutoff: 5000, pan: 0.25 });
  };
  const clap = (at) => {
    for (const late of [0, 0.011, 0.023]) hit(ctx, snare, { at: at + late, length: late === 0.023 ? 0.13 : 0.02, attack: 0.001, gain: 0.13, buffer: grain, filter: "bandpass", cutoff: 1300, q: 1.6 });
  };
  const bassNote = (at, midi, length) => {
    for (const [wave, gain, up] of [["sawtooth", 0.27, 0], ["square", 0.17, 0], ["sine", 0.12, 12]]) {
      hit(ctx, out, { at, length: length + 0.08, hold: length * 0.6, gain, wave, freq: hertz(midi + up), cutoff: 2400, toCutoff: 260, q: 5 });
    }
  };
  /** Wooden pluck: a short tone with a knock two octaves up. */
  const marimba = (at, midi, pan) => {
    hit(ctx, wet, { at, length: 0.32, attack: 0.002, gain: 0.17, wave: "sine", freq: hertz(midi), pan });
    hit(ctx, wet, { at, length: 0.07, attack: 0.001, gain: 0.08, wave: "sine", freq: hertz(midi) * 4, pan });
  };
  const drop = (at, freq, pan) => hit(ctx, hall, { at, length: 0.1, gain: 0.3, wave: "sine", freq, toFreq: freq * 2.6, pan });
  const tom = (at, freq, pan) => {
    hit(ctx, snare, { at, length: 0.32, gain: 0.42, wave: "sine", freq, toFreq: freq * 0.42, pan });
    hit(ctx, snare, { at, length: 0.12, gain: 0.12, wave: "triangle", freq: freq * 2, toFreq: freq, pan });
  };

  SONG.slice(first, first + count).forEach((name, i) => {
    const bar = first + i;
    const start = i * BAR;
    const at = (beat) => start + beat * BEAT;
    const [root, chord] = CHORDS[name];
    const part = Math.floor(bar / PART), step = bar % PART;
    const last = step === PART - 1;
    const busy = part > 0 || step >= 2;

    // Groove
    for (const [beat, beats, up] of GROOVE) bassNote(at(beat), root + up, beats * BEAT);
    for (const beat of step % 2 ? [0, 1.75, 2.5] : [0, 2.5]) kick(at(beat));
    if (busy) for (const beat of last ? [1] : [1, 3]) {
      crack(at(beat));
      clap(at(beat));
    }
    if (busy) for (let n = 0; n < 16; n++) if (n % 4 !== 0) hat(at(n / 4), n % 4 === 2 ? 0.07 : 0.035);
    if (last) [[2.5, 210, -0.6], [2.75, 210, -0.6], [3, 160, 0], [3.25, 160, 0], [3.5, 115, 0.6], [3.75, 115, 0.6]].forEach(([beat, freq, pan]) => tom(at(beat), freq, pan));
    if (step % 2 === 1) [[2.25, 620, -0.7], [2.75, 840, 0.7], [3.75, 700, 0]].forEach(([beat, freq, pan]) => drop(at(beat), freq, pan));

    // Marimba answers between the beats
    if (part === 1 || (part === 0 && step >= 4)) {
      [[0.5, 1], [1, 2], [1.5, 3], [2.25, 2], [3, 3], [3.5, 1]].forEach(([beat, note], n) => marimba(at(beat), chord[note] + 12, n % 2 ? 0.6 : -0.6));
    }

    // Chords: short brass in the groove, wide and slow in the middle part
    if (part === 2) {
      chord.forEach((midi, n) => {
        for (const side of [-1, 1]) hit(ctx, wet, { at: start, length: BAR * 1.12, hold: BAR * 0.7, attack: 0.1, gain: 0.05, wave: "sawtooth", freq: hertz(midi), detune: side * (9 + n), cutoff: 1300, toCutoff: 4200, pan: side * 0.8 });
      });
    } else if (busy) {
      for (const beat of [1.5, 3.75]) for (const midi of chord) for (const detune of [-8, 8]) {
        hit(ctx, wet, { at: at(beat), length: 0.22, hold: 0.07, gain: 0.05, wave: "sawtooth", freq: hertz(midi), detune, cutoff: 5500, toCutoff: 1200, pan: detune / 12 });
      }
    }

    // Lead: two detuned saws and a square, short and dry in the riff, singing in the middle
    const tune = part === 1 ? RIFF[step % 4] : part === 2 ? MIDDLE[step] : [];
    for (const [beat, beats, midi] of tune) {
      const length = beats * BEAT + (part === 1 ? 0.06 : 0.14), hold = beats * BEAT * 0.75;
      for (const detune of [-7, 7]) hit(ctx, wet, { at: at(beat), length, hold, attack: 0.006, gain: 0.15, wave: "sawtooth", freq: hertz(midi), detune, cutoff: 6500, toCutoff: 2600, q: 1.5, pan: detune / 30, vibrato: part === 2 ? 14 : 0 });
      hit(ctx, wet, { at: at(beat), length, hold, attack: 0.006, gain: 0.09, wave: "square", freq: hertz(midi - 12), cutoff: 3500 });
      if (part === 2) bell(ctx, wet, { at: at(beat), length: length + 0.4, gain: 0.1, midi });
    }
  });

  return ctx.startRendering();
}

/** The whole loop as [left, right]. Short pieces render side by side, which is much faster than one long one. */
export async function renderMusic() {
  const step = 2;
  const pieces = await Promise.all(Array.from({ length: SONG.length / step }, (_, i) => renderBars(i * step, step)));
  const frames = Math.round(LOOP * RATE);
  const mix = new AudioBuffer({ numberOfChannels: 2, length: frames, sampleRate: RATE });
  pieces.forEach((piece, p) => {
    const offset = Math.round(p * step * BAR * RATE);
    for (const c of [0, 1]) {
      const from = piece.getChannelData(c), to = mix.getChannelData(c);
      // Tails run into the next piece, and the last one into the start of the loop.
      for (let i = 0; i < from.length; i++) to[(offset + i) % frames] += from[i];
    }
  });

  // Even out the level. One second of run-up lets the compressor settle before the loop starts.
  const ctx = new OfflineAudioContext(2, frames + RATE, RATE);
  const source = ctx.createBufferSource(), glue = ctx.createDynamicsCompressor();
  source.buffer = mix;
  source.loop = true;
  glue.threshold.value = -16;
  glue.ratio.value = 3;
  source.connect(glue).connect(ctx.destination);
  source.start(0, LOOP - 1);
  const mastered = await ctx.startRendering();
  const sides = [0, 1].map((c) => mastered.getChannelData(c).slice(RATE));
  let peak = 0;
  for (const side of sides) for (const sample of side) peak = Math.max(peak, Math.abs(sample));
  for (const side of sides) for (let i = 0; i < side.length; i++) side[i] *= 0.9 / peak;
  return sides;
}

let ctx = null, master = null, grain = null, music = null;
let mode = "stop", muted = false, position = 0, running = null, chimes = null;
try { muted = localStorage.getItem("sound") === "off"; } catch { /* storage may be blocked */ }

/** Holds a running sound: `end` fades it out like a tape losing speed. */
function deck(sources, level, onEnd) {
  return {
    end(seconds) {
      const now = ctx.currentTime;
      for (const source of sources) {
        const speed = source.playbackRate ?? source.frequency;
        speed.cancelScheduledValues(now);
        speed.setValueAtTime(speed.value, now);
        speed.linearRampToValueAtTime(speed.value * 0.05, now + seconds);
        source.stop(now + seconds + 0.05);
      }
      level.gain.setValueAtTime(level.gain.value, now);
      level.gain.linearRampToValueAtTime(0, now + seconds);
      onEnd?.(now);
    },
  };
}

function tape(sides, offset) {
  const buffer = ctx.createBuffer(2, sides[0].length, RATE);
  sides.forEach((data, c) => buffer.copyToChannel(data, c));
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.start(0, offset);
  return source;
}

function room(source, gain, filter, cutoff, q = 0.7) {
  const tone = ctx.createBiquadFilter();
  tone.type = filter;
  tone.frequency.value = cutoff;
  tone.Q.value = q;
  const level = ctx.createGain();
  level.gain.value = gain;
  source.connect(tone).connect(level);
  return level;
}

function startPlaying() {
  const now = ctx.currentTime;
  const level = ctx.createGain();
  level.connect(master);
  const source = tape(music, position);
  source.playbackRate.setValueAtTime(0.3, now);
  source.playbackRate.linearRampToValueAtTime(1, now + 0.35);
  // Worn tape: the pitch drifts a little.
  const wow = ctx.createOscillator(), depth = ctx.createGain();
  wow.frequency.value = 0.6;
  depth.gain.value = 0.003;
  wow.connect(depth).connect(source.playbackRate);
  wow.start();
  source.onended = () => wow.stop();
  source.connect(level);
  const player = deck([source], level, (end) => { position = (position + end - now) % LOOP; });
  /** The tape slips for a moment, as when the tracking jumps. */
  player.slip = () => {
    const at = Math.max(ctx.currentTime, now + 0.36), speed = source.playbackRate;
    speed.cancelScheduledValues(at);
    speed.setValueAtTime(1, at);
    speed.linearRampToValueAtTime(0.8, at + 0.07);
    speed.linearRampToValueAtTime(1.04, at + 0.18);
    speed.linearRampToValueAtTime(1, at + 0.28);
  };
  return player;
}

function startRewinding() {
  const now = ctx.currentTime;
  const level = ctx.createGain();
  level.connect(master);
  const sources = [];
  if (music) {
    const backwards = tape(music.map((data) => data.slice().reverse()), LOOP - position);
    backwards.playbackRate.setValueAtTime(0.6, now);
    backwards.playbackRate.exponentialRampToValueAtTime(7, now + 0.9);
    room(backwards, 0.9, "highpass", 450).connect(level);
    sources.push(backwards);
  }
  const whirr = ctx.createBufferSource();
  whirr.buffer = grain;
  whirr.loop = true;
  whirr.playbackRate.setValueAtTime(0.4, now);
  whirr.playbackRate.linearRampToValueAtTime(1.3, now + 0.9);
  whirr.start();
  room(whirr, 0.035, "bandpass", 1500, 2).connect(level);
  const motor = ctx.createOscillator();
  motor.type = "sawtooth";
  motor.frequency.setValueAtTime(55, now);
  motor.frequency.exponentialRampToValueAtTime(230, now + 1);
  motor.start();
  room(motor, 0.07, "lowpass", 900).connect(level);
  return deck([...sources, whirr, motor], level, () => { position = 0; });
}

/** A heavy key on an old recorder. */
function clunk(delay = 0) {
  const at = ctx.currentTime + delay;
  hit(ctx, master, { at, length: 0.13, gain: 0.7, wave: "sine", freq: 130, toFreq: 45 });
  hit(ctx, master, { at, length: 0.035, gain: 0.14, buffer: grain, filter: "bandpass", cutoff: 2300 });
  hit(ctx, master, { at: at + 0.07, length: 0.03, gain: 0.08, buffer: grain, filter: "bandpass", cutoff: 3400 });
}

const ready = () => ctx && !muted && ctx.state === "running";

function apply(previous) {
  if (!ready()) return;
  running?.end(mode === "rew" || previous === "rew" ? 0.12 : 0.5);
  running = null;
  if (mode !== previous) clunk(previous === "rew" ? 0.08 : 0);
  if (mode === "play" && music) running = startPlaying();
  else if (mode === "rew") running = startRewinding();
}

export const sound = {
  get muted() { return muted; },

  /** play, pause, stop or rew. Remembered until sound is allowed. */
  mode(next) {
    if (next === mode) return;
    const previous = mode;
    mode = next;
    apply(previous);
  },

  /** Renders the music ahead of time. This needs no permission and makes no sound. */
  prepare() {
    return (this.rendering ??= renderMusic().then((data) => {
      music = data;
      if (mode === "play" && !running) apply(mode);
    }));
  },

  /** Browsers allow sound only after a click or key press, so call this from one. */
  async unlock() {
    if (muted) return;
    try {
      if (!ctx) {
        ctx = new AudioContext({ latencyHint: "interactive" });
        const limiter = ctx.createDynamicsCompressor();
        master = ctx.createGain();
        master.gain.value = VOLUME;
        master.connect(limiter).connect(ctx.destination);
        grain = noise(ctx, 1);
      }
      if (ctx.state !== "running") {
        await ctx.resume();
        if (!running) apply(mode);
      }
      await this.prepare();
    } catch (error) {
      console.warn("Sound is not available:", error);
    }
  },

  setMuted(value) {
    muted = value;
    try { localStorage.setItem("sound", muted ? "off" : "on"); } catch { /* storage may be blocked */ }
    if (!muted) return this.unlock();
    chimes?.disconnect();
    running?.end(0.05);
    running = null;
    // Leave time for the fade, then free the audio device.
    setTimeout(() => { if (muted) ctx?.suspend(); }, 150);
  },

  /** Between cards. */
  skip() {
    chimes?.disconnect();
    if (ready()) running?.slip?.();
  },

  /** One rising note per unlocked badge, at the given delays in ms. */
  chime(delays) {
    if (!ready()) return;
    chimes = ctx.createGain();
    chimes.connect(master);
    delays.forEach((delay, i) => hit(ctx, chimes, { at: ctx.currentTime + delay / 1000, length: 0.28, gain: 0.1, wave: "square", freq: hertz(69 + [0, 3, 5, 7, 10, 12, 15, 17][i % 8]), cutoff: 3500 }));
  },

  /** For tests: what is going on. */
  get state() { return { mode, muted, context: ctx?.state ?? "none", running: Boolean(running), rendered: Boolean(music) }; },
};
