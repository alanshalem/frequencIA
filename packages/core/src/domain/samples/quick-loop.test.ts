import { describe, expect, it } from 'vitest';

import { analyzeSample } from './names.js';
import { planQuickLoop, SIMPLER_ROOT } from './quick-loop.js';
import type { Sample } from './samples.js';

let nextId = 1;

function sample(relativePath: string, durationSec: number): Sample {
  const facts = analyzeSample(relativePath, durationSec);
  return { id: nextId++, path: `/lib/${relativePath}`, root: '/lib', durationSec, ...facts };
}

const LIBRARY: Sample[] = [
  sample('Loops/Drums/Full/Deep House 120 bpm.wav', 8),
  sample('Loops/Drums/Full/Minimal House 127 bpm.wav', 7.5),
  sample('Loops/Drums/Full/Break 90 bpm.wav', 10.6),
  sample('Loops/Drums/Full/DnB 174 bpm.wav', 5.5),
  sample('Loops/Bass/Sub Bass Am 124 bpm.wav', 7.7),
  sample('Loops/Bass/Bass Funk 95 bpm.wav', 10),
  sample('Loops/Tonal/Keys/Rhodes Chords 122 bpm.wav', 7.9),
  sample('Loops/Tonal/Synth/Arp Fm 128 bpm.wav', 7.5),
  sample('One Shots/Drums/Kick/Kick 1.wav', 0.5),
  sample('One Shots/Drums/Kick/Kick 2.wav', 0.5),
  sample('One Shots/Drums/Snare/Snare 1.wav', 0.3),
  sample('One Shots/Drums/Clap/Clap 1.wav', 0.3),
  sample('One Shots/Drums/Hihat/Hat 1.wav', 0.1),
  sample('One Shots/Drums/Hihat/Hat 2.wav', 0.1),
];

const base = { tempo: 124, bars: 2, categories: ['drums', 'bass', 'melodic'] as const };

describe('planQuickLoop', () => {
  it('is reproducible: same seed and library, same result, whatever the input order', () => {
    const first = planQuickLoop(LIBRARY, { ...base, seed: 42 });
    const again = planQuickLoop([...LIBRARY].reverse(), { ...base, seed: 42 });
    expect(again).toEqual(first);
  });

  it('different seeds give different ideas', () => {
    const results = new Set(
      [1, 2, 3, 4, 5, 6, 7, 8].map((seed) =>
        planQuickLoop(LIBRARY, { ...base, seed })
          .parts.map((part) => part.sample.name)
          .join('|'),
      ),
    );
    expect(results.size).toBeGreaterThan(2);
  });

  it('only picks loops whose tempo fits (also at half or double time)', () => {
    for (let seed = 0; seed < 40; seed += 1) {
      const plan = planQuickLoop(LIBRARY, { ...base, seed, drums: 'loop' });
      const names = plan.parts.map((part) => part.sample.name);
      expect(names).not.toContain('Break 90 bpm');
      expect(names).not.toContain('Bass Funk 95 bpm');
    }
    const halfTime = planQuickLoop(LIBRARY, {
      ...base,
      tempo: 87,
      seed: 1,
      categories: ['drums'],
      drums: 'loop',
    });
    expect(halfTime.parts[0]?.sample.name).toMatch(/DnB 174|Break 90/);
  });

  it('builds a drum kit from one-shots with MIDI patterns for Simpler', () => {
    const plan = planQuickLoop(LIBRARY, { ...base, seed: 3, categories: ['drums'], drums: 'kit' });
    expect(plan.parts.map((part) => part.type)).toEqual(['one-shot', 'one-shot', 'one-shot']);
    const [kick, backbeat, hihat] = plan.parts;
    expect(kick).toMatchObject({ voice: 'kick', trackName: 'QL Kick' });
    expect(['snare', 'clap']).toContain(backbeat?.type === 'one-shot' ? backbeat.voice : '');
    expect(hihat).toMatchObject({ voice: 'hihat', trackName: 'QL Hihat' });
    for (const part of plan.parts) {
      if (part.type !== 'one-shot') continue;
      expect(part.notes.length).toBeGreaterThan(0);
      expect(part.notes.every((note) => note.pitch === SIMPLER_ROOT)).toBe(true);
      expect(part.notes.every((note) => note.startTime < 8)).toBe(true);
    }
    expect(kick?.type === 'one-shot' && kick.notes.some((note) => note.startTime === 4)).toBe(true);
  });

  it('reports categories the library cannot fill', () => {
    const plan = planQuickLoop(LIBRARY, { ...base, seed: 1, categories: ['fx', 'bass'] });
    expect(plan.missing).toEqual(['fx']);
    expect(plan.parts.map((part) => part.trackName)).toEqual(['QL Bass']);
    const noKit = planQuickLoop(
      LIBRARY.filter((s) => s.drum !== 'hihat'),
      { ...base, seed: 1, categories: ['drums'], drums: 'kit' },
    );
    expect(noKit.missing).toEqual(['drums']);
  });

  it('falls back to loops with unknown tempo when none fits', () => {
    const library = [sample('Loops/Textures/Wind.wav', 12), sample('Loops/FX/Riser 90 bpm.wav', 6)];
    const plan = planQuickLoop(library, { ...base, seed: 1, categories: ['fx'] });
    expect(plan.parts[0]?.sample.name).toBe('Wind');
  });
});
