import { describe, expect, it } from 'vitest';

import type { ChatEvent, TranscriptItem } from '../../../shared/ipc';
import { createTranslate } from '../i18n';
import { applyChatEvent, resolveApproval } from './transcript';
import { localizeHint, resultHints, summarizeResult, toolLabel, toolTrackIndex } from './tools';

function run(events: ChatEvent[], start: TranscriptItem[] = []): TranscriptItem[] {
  return events.reduce<TranscriptItem[]>((items, event) => applyChatEvent(items, event), start);
}

const ok = (output: unknown) => ({ ok: true as const, output });

describe('applyChatEvent', () => {
  it('builds a turn: request, streamed reasoning and text, and a finished tool', () => {
    const items = run([
      { type: 'turn-start', request: 'creá un beat' },
      { type: 'reasoning', delta: 'Necesito ' },
      { type: 'reasoning', delta: 'un track.' },
      { type: 'tool-start', toolCallId: 'c1', name: 'create_track', input: { name: 'Drums' } },
      {
        type: 'tool-end',
        toolCallId: 'c1',
        name: 'create_track',
        input: { name: 'Drums' },
        outcome: ok({ track_index: 0, name: 'Drums' }),
        durationMs: 81,
        mutates: true,
      },
      { type: 'text', delta: 'Listo, ' },
      { type: 'text', delta: 'creé Drums.' },
      { type: 'turn-end', aborted: false, error: null },
    ]);
    expect(items.map((item) => item.kind)).toEqual(['user', 'reasoning', 'tool', 'assistant']);
    expect(items[1]).toMatchObject({ text: 'Necesito un track.' });
    expect(items[2]).toMatchObject({ status: 'ok', durationMs: 81, output: { track_index: 0 } });
    expect(items[3]).toMatchObject({ text: 'Listo, creé Drums.' });
  });

  it('keeps tool errors visible with their code', () => {
    const [tool] = run([
      {
        type: 'tool-end',
        toolCallId: 'c1',
        name: 'set_tempo',
        input: { bpm: 5 },
        outcome: { ok: false, error: { code: 'INVALID_INPUT', message: 'bpm: Too small' } },
        durationMs: 2,
        mutates: true,
      },
    ]);
    expect(tool).toMatchObject({ kind: 'tool', status: 'error', error: { code: 'INVALID_INPUT' } });
  });

  it('turns an approval request into a card that resumes when approved', () => {
    let items = run([
      {
        type: 'approval-request',
        approvalId: 'a1',
        toolCallId: 'c9',
        toolName: 'delete_track',
        input: { track_index: 2 },
      },
    ]);
    expect(items[0]).toMatchObject({ status: 'awaiting-approval', approvalId: 'a1' });
    items = resolveApproval(items, 'a1', true);
    expect(items[0]).toMatchObject({ status: 'running' });
    items = applyChatEvent(items, {
      type: 'tool-end',
      toolCallId: 'c9',
      name: 'delete_track',
      input: { track_index: 2 },
      outcome: ok({ deleted: true }),
      durationMs: 5,
      mutates: true,
    });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ status: 'ok' });
  });

  it('marks a denied approval', () => {
    const items = resolveApproval(
      run([
        { type: 'approval-request', approvalId: 'a1', toolCallId: 'c1', toolName: 'x', input: {} },
      ]),
      'a1',
      false,
    );
    expect(items[0]).toMatchObject({ status: 'denied' });
  });

  it('fails tools left running when the turn is stopped, and shows errors', () => {
    const items = run([
      { type: 'tool-start', toolCallId: 'c1', name: 'write_drum_pattern', input: {} },
      { type: 'error', message: 'cannot reach Ableton' },
      { type: 'turn-end', aborted: true, error: null },
    ]);
    expect(items[0]).toMatchObject({ status: 'error' });
    expect(items[1]).toMatchObject({ kind: 'error', message: 'cannot reach Ableton' });
  });

  it('never mutates the previous array', () => {
    const before: TranscriptItem[] = [{ kind: 'assistant', id: 'a', text: 'ho' }];
    const after = applyChatEvent(before, { type: 'text', delta: 'la' });
    expect(before[0]).toMatchObject({ text: 'ho' });
    expect(after[0]).toMatchObject({ text: 'hola' });
  });
});

const es = createTranslate('es');
const en = createTranslate('en');

describe('tool presentation', () => {
  it('has Spanish labels and falls back to the raw name', () => {
    expect(toolLabel('write_drum_pattern', es)).toBe('Escribir batería');
    expect(toolLabel('future_tool', es)).toBe('future_tool');
  });

  it('labels the mix report and probe tools in both languages', () => {
    expect(toolLabel('analyze_mix', es)).toBe('Analizar mezcla');
    expect(toolLabel('mix_report', es)).toBe('Informe técnico de mezcla');
    expect(toolLabel('probe_chain', es)).toBe('Medir cadena de plugins');
    expect(toolLabel('remove_probes', es)).toBe('Quitar sondas');
    expect(toolLabel('analyze_mix', en)).toBe('Analyze mix');
    expect(toolLabel('mix_report', en)).toBe('Technical mix report');
    expect(toolLabel('probe_chain', en)).toBe('Measure plugin chain');
    expect(toolLabel('remove_probes', en)).toBe('Remove probes');
  });

  it.each([
    ['set_tempo', { tempo: 128 }, '128 BPM'],
    ['create_track', { track_index: 0, name: 'Drums' }, '"Drums" en la posición 1'],
    ['create_midi_clip', { bars: 1, scene_index: 0 }, '1 compás en la escena 1'],
    ['add_notes', { added: 1 }, '1 nota agregada'],
    [
      'write_drum_pattern',
      { style: 'house', bars: 4, notes_added: 88, scene_index: 1 },
      'house, 4 compases, 88 notas en la escena 2',
    ],
    ['undo', { undone: false }, 'No había nada para deshacer'],
    ['get_session_info', { tracks: [{}, {}], tempo: 120 }, '2 tracks, 120 BPM'],
    [
      'write_chord_progression',
      { chords: ['Am', 'F'], notes_added: 8, scene_index: 0 },
      'Am F, 8 notas en la escena 1',
    ],
    ['load_instrument', { loaded: 'Operator' }, 'Operator cargado'],
    ['load_instrument', { loaded: false, candidates: [{}, {}] }, '2 opciones para elegir'],
    [
      'set_device_parameter',
      { parameter: 'Filter Freq', from: '20.00 kHz', to: '800 Hz' },
      'Filter Freq: 20.00 kHz → 800 Hz',
    ],
    ['set_device_on', { on: false }, 'Apagado'],
    ['rename_track', { name: 'Bass' }, '"Bass"'],
    [
      'set_mixer',
      { target: 'track 0', volume: '-6.0 dB', pan: '25L', mute: true },
      '-6.0 dB, 25L, mute',
    ],
    ['delete_track', { deleted: 'Drums', tracks_left: 2 }, '"Drums" borrado'],
    [
      'write_euclidean_rhythm',
      { pattern: 'x..x..x.', notes_added: 6, clip: 'created' },
      'x..x..x. · 6 notas',
    ],
    [
      'transform_clip',
      { notes: 4, transposed: -12, quantized: '1/16 at 100%', humanize_seed: 3 },
      '-12 semitonos, cuantizado 1/16 at 100%, humanizado',
    ],
    ['transport', { fired_scene: 1 }, 'Escena 2 lanzada'],
    ['transport', { playing: false }, 'Detenido'],
    ['create_track', { return_index: 0, name: 'Reverb' }, 'Return "Reverb"'],
    ['add_notes', { removed: 3, added: 2 }, '2 notas (reemplazadas)'],
    [
      'write_clip_automation',
      { parameter: 'Filter Freq', points: 2, from: '200.0 Hz', to: '8.00 kHz' },
      'Filter Freq: 200.0 Hz → 8.00 kHz',
    ],
    [
      'duplicate_clip_to_arrangement',
      { track_index: 0, copies: 2, from_bar: 9, to_bar: 17, undo_steps: 2 },
      'Compás 9 a 17',
    ],
    ['create_scene', { scene_index: 2, name: 'Drop' }, 'Escena 3 "Drop"'],
    [
      'write_drum_pattern',
      { style: 'house', bars: 4, notes_added: 40, start_bar: 17, arrangement_clip: 0 },
      'house, 4 compases, 40 notas en el compás 17 del Arrangement',
    ],
    [
      'get_arrangement',
      { end_bar: 33, tracks: [{ clips: [{}, {}] }, { clips: [{}] }] },
      '3 clips, hasta el compás 33',
    ],
    [
      'arrange_scenes',
      { sections: [{ from_bar: 1 }, { from_bar: 9 }], to_bar: 17, copies: 6 },
      '2 secciones, compás 1 a 17',
    ],
    [
      'delete_arrangement_clip',
      { deleted: 'Hook', from_bar: 9, to_bar: 11 },
      '"Hook" borrado (compás 9 a 11)',
    ],
    ['transport', { view: 'arrangement' }, 'Vista Arrangement'],
    [
      'design_sound',
      { recipe: 'rubber_bass', instrument: 'Operator', parameters_set: 19 },
      'rubber_bass en Operator (19 parámetros)',
    ],
    [
      'add_effects',
      { chain: 'bass', devices: ['EQ Eight', 'Compressor'], sidechain_from: 'Kick' },
      'EQ Eight → Compressor, sidechain desde "Kick"',
    ],
    ['balance_mix', { changed: [{}, {}], undo_steps: 2 }, '2 faders ajustados'],
    ['add_transition', { kind: 'kick_out', at_bar: 33 }, 'Sin kick antes del compás 33'],
    ['transport', { loop: { from_bar: 17, bars: 8 } }, 'Loop en los compases 17–25'],
    ['transport', { loop: false }, 'Loop apagado'],
    ['transport', { playing: true, from_bar: 1 }, 'Reproduciendo el Arrangement desde el compás 1'],
  ])('summarizes %s', (name, output, summary) => {
    expect(summarizeResult(name, output, es)).toBe(summary);
  });

  it('finds the touched track from the output or the input', () => {
    expect(toolTrackIndex({ track_index: 1 }, { track_index: 3 })).toBe(3);
    expect(toolTrackIndex({ track_index: 1 }, undefined)).toBe(1);
    expect(toolTrackIndex({}, {})).toBeNull();
  });

  it('translates the hints tools return for the model', () => {
    expect(
      localizeHint(
        'the track has no instrument yet: it will be silent until a Drum Rack kit is loaded',
        es,
      ),
    ).toBe(
      'El track todavía no tiene instrumento: no va a sonar hasta que cargues un kit de Drum Rack.',
    );
    expect(
      localizeHint(
        'the track has no instrument yet: it will be silent until a bass instrument is loaded (use load_instrument)',
        es,
      ),
    ).toBe(
      'El track todavía no tiene instrumento: no va a sonar hasta que cargues un instrumento de bajo.',
    );
    expect(
      localizeHint(
        'dnb usually sits at 170-176 BPM; the set is at 120 BPM (use set_tempo if the user wants the typical feel)',
        es,
      ),
    ).toBe('dnb suele ir entre 170 y 176 BPM; el set está a 120 BPM.');
    expect(localizeHint('algo nuevo', es)).toBe('algo nuevo');
  });

  it('presents tools in English', () => {
    expect(toolLabel('write_drum_pattern', en)).toBe('Write drums');
    expect(toolLabel('future_tool', en)).toBe('future_tool');
    expect(
      summarizeResult(
        'write_drum_pattern',
        { style: 'house', bars: 4, notes_added: 88, scene_index: 1 },
        en,
      ),
    ).toBe('house, 4 bars, 88 notes in scene 2');
    expect(summarizeResult('create_midi_clip', { bars: 1, scene_index: 0 }, en)).toBe(
      '1 bar in scene 1',
    );
    expect(summarizeResult('transport', { loop: { from_bar: 17, bars: 8 } }, en)).toBe(
      'Loop over bars 17–25',
    );
    expect(summarizeResult('undo', { undone: false }, en)).toBe('There was nothing to undo');
    expect(
      localizeHint(
        'the track has no instrument yet: it will be silent until a bass instrument is loaded (use load_instrument)',
        en,
      ),
    ).toBe('The track has no instrument yet: it will be silent until a bass instrument is loaded.');
    expect(localizeHint('something new', en)).toBe('something new');
  });

  it('extracts hints', () => {
    expect(resultHints({ hints: ['cargá un Drum Rack', 3] })).toEqual(['cargá un Drum Rack']);
    expect(resultHints(null)).toEqual([]);
  });
});
