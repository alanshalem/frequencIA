import { describe, expect, it } from 'vitest';

import type { Note } from '../model.js';
import { DRUM_VOICES } from './drums.js';
import { parseChord } from './harmony.js';
import { composeSong, type SongClip, type SongOptions, type SongPart } from './song.js';

const CHORDS = ['i', 'VI', 'III', 'VII'].map((symbol) => parseChord(symbol, 'A', 'minor'));

const BASE: SongOptions = {
  style: 'house',
  chords: CHORDS,
  barsPerChord: 1,
  sections: [
    { kind: 'intro', bars: 8 },
    { kind: 'build', bars: 4 },
    { kind: 'drop', bars: 8 },
    { kind: 'break', bars: 4 },
    { kind: 'drop', bars: 8 },
    { kind: 'outro', bars: 4 },
  ],
  beatsPerBar: 4,
  tempo: 124,
  seed: 7,
};

function clip(plan: { clips: SongClip[] }, part: SongPart, section: number): SongClip | undefined {
  return plan.clips.find((candidate) => candidate.part === part && candidate.section === section);
}

function pitches(notes: Note[], pitch: number): Note[] {
  return notes.filter((note) => note.pitch === pitch);
}

describe('composeSong', () => {
  it('lays the sections back to back, in beats from the song start', () => {
    const plan = composeSong(BASE);
    expect(plan.sections.map((section) => [section.kind, section.start, section.length])).toEqual([
      ['intro', 0, 32],
      ['build', 32, 16],
      ['drop', 48, 32],
      ['break', 80, 16],
      ['drop', 96, 32],
      ['outro', 128, 16],
    ]);
    expect(plan.sections.map((section) => section.name)).toEqual([
      'Intro',
      'Build',
      'Drop 1',
      'Break',
      'Drop 2',
      'Outro',
    ]);
  });

  it('each section plays its own parts: no bass in the intro, no drums in the break, a riser in the build only', () => {
    const plan = composeSong(BASE);
    const parts = plan.sections.map((_, index) =>
      plan.clips
        .filter((candidate) => candidate.section === index)
        .map((candidate) => candidate.part)
        .sort(),
    );
    expect(parts).toEqual([
      ['chords', 'drums'],
      ['chords', 'drums', 'riser'],
      ['bass', 'chords', 'drums'],
      ['chords'],
      ['bass', 'chords', 'drums'],
      ['bass', 'chords', 'drums'],
    ]);
  });

  it('every clip spans its section and keeps its notes inside it', () => {
    const plan = composeSong(BASE);
    for (const songClip of plan.clips) {
      const section = plan.sections[songClip.section];
      expect(songClip.start).toBe(section?.start);
      expect(songClip.length).toBe(section?.length);
      expect(songClip.notes.length).toBeGreaterThan(0);
      for (const note of songClip.notes) {
        expect(note.startTime).toBeGreaterThanOrEqual(0);
        expect(note.startTime + note.duration).toBeLessThanOrEqual(songClip.length + 1e-6);
      }
    }
  });

  it('is reproducible by seed, and another seed changes it', () => {
    expect(composeSong(BASE)).toEqual(composeSong(BASE));
    const other = composeSong({ ...BASE, seed: 8 });
    expect(clip(other, 'drums', 2)?.notes).not.toEqual(clip(composeSong(BASE), 'drums', 2)?.notes);
  });

  it('repeated sections are variations, not copies', () => {
    const plan = composeSong(BASE);
    expect(clip(plan, 'drums', 4)?.notes).not.toEqual(clip(plan, 'drums', 2)?.notes);
  });

  it('cuts every part on the last beat before a drop', () => {
    const plan = composeSong(BASE);
    const build = plan.clips.filter((candidate) => candidate.section === 1);
    expect(build.length).toBeGreaterThan(0);
    for (const songClip of build) {
      for (const note of songClip.notes) {
        expect(note.startTime + note.duration).toBeLessThanOrEqual(songClip.length - 1 + 1e-6);
      }
    }
  });

  it('the build rolls the snare, faster and louder towards the drop, and drops the kick', () => {
    const drums = clip(composeSong(BASE), 'drums', 1)?.notes ?? [];
    expect(pitches(drums, DRUM_VOICES.kick)).toEqual([]);
    const roll = pitches(drums, DRUM_VOICES.snare);
    // 2 bars: 16ths in the first, 32nds in the second up to the cut.
    expect(roll.length).toBeGreaterThanOrEqual(16 + 24);
    expect(roll[0]?.startTime).toBeCloseTo(8, 1);
    const first = roll.slice(0, 4).map((note) => note.velocity);
    const last = roll.slice(-4).map((note) => note.velocity);
    expect(Math.min(...last)).toBeGreaterThan(Math.max(...first));
  });

  it('the riser climbs in pitch and density through the build', () => {
    const riser = clip(composeSong(BASE), 'riser', 1)?.notes ?? [];
    const firstBar = riser.filter((note) => note.startTime < 4);
    const lastBar = riser.filter((note) => note.startTime >= 12);
    expect(lastBar.length).toBeGreaterThan(firstBar.length);
    expect(Math.min(...lastBar.map((note) => note.pitch))).toBeGreaterThan(
      Math.max(...firstBar.map((note) => note.pitch)),
    );
  });

  it('a drop starts with a crash', () => {
    const plan = composeSong(BASE);
    for (const section of [2, 4]) {
      const crashes = pitches(clip(plan, 'drums', section)?.notes ?? [], DRUM_VOICES.crash);
      expect(crashes[0]?.startTime).toBeCloseTo(0, 1);
    }
  });

  it('a fill closes a section that does not lead into a drop', () => {
    const drums = clip(composeSong(BASE), 'drums', 2)?.notes ?? [];
    const fill = drums.filter(
      (note) =>
        note.startTime >= 31 - 0.05 &&
        [DRUM_VOICES.snare, DRUM_VOICES.highTom, DRUM_VOICES.midTom, DRUM_VOICES.lowTom].includes(
          note.pitch as 38,
        ),
    );
    expect(fill.length).toBeGreaterThanOrEqual(3);
  });

  it('the last section ends without a fill', () => {
    const drums = clip(composeSong(BASE), 'drums', 5)?.notes ?? [];
    const toms = drums.filter((note) =>
      [DRUM_VOICES.highTom, DRUM_VOICES.midTom, DRUM_VOICES.lowTom].includes(note.pitch as 50),
    );
    expect(toms).toEqual([]);
  });

  it('rejects an empty structure, bad bar counts and songs that are too long', () => {
    expect(() => composeSong({ ...BASE, sections: [] })).toThrow(RangeError);
    expect(() => composeSong({ ...BASE, sections: [{ kind: 'drop', bars: 0 }] })).toThrow(
      RangeError,
    );
    expect(() => composeSong({ ...BASE, sections: [{ kind: 'drop', bars: 1.5 }] })).toThrow(
      RangeError,
    );
    expect(() =>
      composeSong({
        ...BASE,
        sections: Array.from({ length: 9 }, () => ({ kind: 'drop', bars: 64 })),
      }),
    ).toThrow(/at most 512 bars/);
  });
});
