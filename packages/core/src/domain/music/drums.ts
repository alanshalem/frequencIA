// Mapa General MIDI de percusión, que también siguen los kits de Drum Rack de Ableton
// (C1 = 36 = kick, D1 = snare, D#1 = clap, F#1 = hat cerrado, A#1 = hat abierto).

export const DRUM_VOICES = {
  kick: 36,
  rim: 37,
  snare: 38,
  clap: 39,
  closedHat: 42,
  pedalHat: 44,
  lowTom: 45,
  openHat: 46,
  midTom: 47,
  crash: 49,
  highTom: 50,
  ride: 51,
  tambourine: 54,
  cowbell: 56,
  shaker: 70,
} as const;

export type DrumVoice = keyof typeof DRUM_VOICES;
