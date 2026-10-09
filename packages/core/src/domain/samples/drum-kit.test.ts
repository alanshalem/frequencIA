import { describe, expect, it } from 'vitest';

import { InMemorySampleRepository } from '../../testing/memory-samples.js';
import { assignDrumPads, drumNote } from './drum-kit.js';

const library = new InMemorySampleRepository();
const kick = library.add('One Shots/Drums/Kick/Kick 808.wav', 0.5);
const kick2 = library.add('One Shots/Drums/Kick/Kick Punchy.wav', 0.5);
const snare = library.add('One Shots/Drums/Snare/Snare Tight.wav', 0.3);
const clap = library.add('One Shots/Drums/Clap/Clap Big.wav', 0.3);
const closed = library.add('One Shots/Drums/Hihat/Hihat Closed 1.wav', 0.1);
const open = library.add('One Shots/Drums/Hihat/Hihat Open 2.wav', 0.6);
const conga = library.add('One Shots/Drums/Conga/Conga Hi.wav', 0.4);
const pad = library.add('Loops/Tonal/Pad Warm 90 bpm.wav', 8);

describe('drumNote', () => {
  it('follows the General MIDI map write_drum_pattern uses', () => {
    expect([kick, snare, clap, closed, open, conga].map(drumNote)).toEqual([
      36,
      38,
      39,
      42,
      46,
      null,
    ]);
  });
});

describe('assignDrumPads', () => {
  it('puts each voice on its note and chokes the hats together', () => {
    expect(
      assignDrumPads([kick, snare, closed, open]).map((p) => [p.note, p.name, p.chokeGroup]),
    ).toEqual([
      [36, 'Kick', undefined],
      [38, 'Snare', undefined],
      [42, 'Hihat', 1],
      [46, 'Hihat', 1],
    ]);
  });

  it('sends extra or unknown samples to free percussion notes', () => {
    expect(assignDrumPads([kick, kick2, conga, pad, clap]).map((p) => [p.note, p.name])).toEqual([
      [36, 'Kick'],
      [37, 'Kick'],
      [41, 'Perc'],
      [43, 'Pad Warm 90 bpm'],
      [39, 'Clap'],
    ]);
  });

  it('respects requested notes and does not reuse them', () => {
    expect(assignDrumPads([snare, kick], [36]).map((p) => p.note)).toEqual([36, 37]);
  });
});
