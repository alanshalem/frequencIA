import { describe, expect, it } from 'vitest';

import { analyzeSample, categorize, parseBpm, parseKey } from './names.js';

describe('parseBpm', () => {
  it.each([
    ['80s Beat 90 bpm', 90],
    ['Loop_120BPM_Am', 120],
    ['house-loop-124-bpm', 124],
    ['bpm128 top', 128],
    ['Break 87.5bpm', 87.5],
    ['Kick 909', null],
    ['Pad 30 bpm', null],
    ['Weird 999bpm', null],
    ['Vocal Patience Main and Harmonies', null],
  ])('%s → %s', (text, bpm) => {
    expect(parseBpm(text)).toBe(bpm);
  });
});

describe('parseKey', () => {
  it.each([
    ['Bass Am 120bpm', 'Am'],
    ['Pad_F#min_90', 'F#m'],
    ['Keys Cmaj', 'C'],
    ['Lead Bbm', 'Bbm'],
    ['Synth E minor', 'Em'],
    ['Chords Db major', 'Db'],
    ['Kick A', null],
    ['HARD AM PAD', null],
    ['Amazing loop', null],
    ['Gm7 chord', null],
  ])('%s → %s', (text, key) => {
    expect(parseKey(text)).toBe(key);
  });
});

describe('categorize', () => {
  it.each([
    [['loops', 'drums', 'full', 'beat'], 'drums'],
    [['bass', 'drum'], 'drums'],
    [['sub', 'bass'], 'bass'],
    [['tonal', 'keys'], 'melodic'],
    [['vocal', 'fx'], 'fx'],
    [['texture'], 'fx'],
    [['misc'], null],
  ])('%j → %s', (tokens, category) => {
    expect(categorize(tokens)).toBe(category);
  });
});

describe('analyzeSample', () => {
  it('reads a loop from the Ableton Core Library layout', () => {
    expect(analyzeSample('Loops/Drums/Full/80s Beat 90 bpm.wav', 10.7)).toEqual({
      name: '80s Beat 90 bpm',
      tags: ['loops', 'drums', 'full'],
      bpm: 90,
      key: null,
      kind: 'loop',
      category: 'drums',
      drum: null,
    });
  });

  it('reads drum one-shots and their voice from the folder', () => {
    expect(analyzeSample('One Shots/Drums/Kick/Kick 808 Boom.wav', 0.6)).toMatchObject({
      kind: 'one-shot',
      category: 'drums',
      drum: 'kick',
    });
    expect(analyzeSample('One Shots\\Drums\\Hihat\\Hat Closed 3.aif', 0.2)).toMatchObject({
      drum: 'hihat',
    });
    expect(analyzeSample('Drums/Conga Hi.wav', 0.4)).toMatchObject({ drum: 'percussion' });
  });

  it('treats multisamples (one note of an instrument) as one-shots', () => {
    expect(analyzeSample('Multisamples/Ikembe/Ikembe A1.wav', 3.2)).toMatchObject({
      kind: 'one-shot',
    });
  });

  it('uses the duration when the name says nothing', () => {
    expect(analyzeSample('Textures/Wind.wav', 12).kind).toBe('loop');
    expect(analyzeSample('Textures/Blip.wav', 0.3).kind).toBe('one-shot');
    expect(analyzeSample('Misc/Unknown.wav', null).kind).toBe('one-shot');
  });

  it('keeps tonal loops with their key', () => {
    expect(analyzeSample('Loops/Tonal/Synth/Arp Fm 128 bpm.wav', 7.5)).toMatchObject({
      kind: 'loop',
      category: 'melodic',
      key: 'Fm',
      bpm: 128,
    });
  });
});
