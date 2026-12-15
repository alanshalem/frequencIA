// Cómo se muestran las tools: nombre para el usuario y resumen del resultado en una línea.
import { hasMessage, type MessageKey, type Translate } from '../i18n';

export function toolLabel(name: string, t: Translate): string {
  const key = `tool.${name}`;
  return hasMessage(key) ? t(key) : name;
}

type Data = Record<string, unknown>;

function asData(value: unknown): Data {
  return typeof value === 'object' && value !== null ? (value as Data) : {};
}

function num(value: unknown): number | null {
  return typeof value === 'number' ? value : null;
}

/** Índice del track que tocó la tool (para pintar la tarjeta con su color). */
export function toolTrackIndex(input: unknown, output: unknown): number | null {
  return num(asData(output).track_index) ?? num(asData(input).track_index);
}

const sceneRef = (data: Data, t: Translate): string =>
  t('sum.sceneRef', { n: (num(data.scene_index) ?? 0) + 1 });

/** Dónde quedó un clip nuevo: un slot de Session o un compás del Arrangement. */
const where = (data: Data, t: Translate): string =>
  num(data.start_bar) === null
    ? t('sum.whereScene', { n: (num(data.scene_index) ?? 0) + 1 })
    : t('sum.whereArrangement', { bar: String(num(data.start_bar)) });

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

const length = (value: unknown): number => (Array.isArray(value) ? value.length : 0);

function loadedSummary(data: Data, t: Translate): string {
  if (data.loaded === false) {
    return t('sum.optionsToPick', { options: t.plural('count.option', length(data.candidates)) });
  }
  return t('sum.loaded', { name: String(data.loaded) });
}

function transportSummary(data: Data, t: Translate): string {
  if (num(data.from_bar) !== null) {
    return t('sum.playFromBar', { bar: String(num(data.from_bar)) });
  }
  if (typeof data.playing === 'boolean') return t(data.playing ? 'sum.playing' : 'sum.stopped');
  if (typeof data.view === 'string') {
    return t(data.view === 'arrangement' ? 'sum.viewArrangement' : 'sum.viewSession');
  }
  if (num(data.position_bar) !== null)
    return t('sum.atBar', { bar: String(num(data.position_bar)) });
  if (data.loop === false) return t('sum.loopOff');
  if (typeof data.loop === 'object' && data.loop !== null) {
    const loop = asData(data.loop);
    const from = num(loop.from_bar) ?? 1;
    return t('sum.loopBars', { from, to: from + (num(loop.bars) ?? 0) });
  }
  if (num(data.fired_scene) !== null) {
    return t('sum.sceneFired', { n: (num(data.fired_scene) ?? 0) + 1 });
  }
  if (num(data.stopped_track) !== null) {
    return t('sum.clipsStopped', { n: (num(data.stopped_track) ?? 0) + 1 });
  }
  const clip = asData(data.fired_clip);
  return t('sum.clipFired', { track: (num(clip.track_index) ?? 0) + 1, scene: sceneRef(clip, t) });
}

function transformSummary(data: Data, t: Translate): string {
  const parts: string[] = [];
  const semitones = num(data.transposed);
  if (semitones !== null) {
    parts.push(t('sum.semitones', { n: `${semitones > 0 ? '+' : ''}${String(semitones)}` }));
  }
  if (typeof data.quantized === 'string') parts.push(t('sum.quantized', { value: data.quantized }));
  if (typeof data.groove === 'string') parts.push(t('sum.groove', { value: data.groove }));
  if (num(data.humanize_seed) !== null) parts.push(t('sum.humanized'));
  return parts.join(', ');
}

export function summarizeResult(name: string, output: unknown, t: Translate): string | null {
  const data = asData(output);
  switch (name) {
    case 'get_session_info':
      return t('sum.sessionInfo', {
        tracks: t.plural('count.track', length(data.tracks)),
        tempo: String(data.tempo),
      });
    case 'set_tempo':
      return t('sum.tempo', { tempo: String(data.tempo) });
    case 'create_track':
      return num(data.return_index) === null
        ? t('sum.trackAt', {
            name: String(data.name),
            position: (num(data.track_index) ?? 0) + 1,
          })
        : t('sum.returnTrack', { name: String(data.name) });
    case 'create_midi_clip':
      return t('sum.clipIn', {
        bars: t.plural('count.bar', num(data.bars) ?? 0),
        where: where(data, t),
      });
    case 'add_notes':
      return num(data.removed) === null
        ? t.plural('count.noteAdded', num(data.added) ?? 0)
        : t('sum.notesReplaced', { notes: t.plural('count.note', num(data.added) ?? 0) });
    case 'write_drum_pattern':
      return t('sum.drumPattern', {
        style: String(data.style),
        bars: t.plural('count.bar', num(data.bars) ?? 0),
        notes: t.plural('count.note', num(data.notes_added) ?? 0),
        where: where(data, t),
      });
    case 'write_chord_progression':
    case 'write_bassline':
      return t('sum.notesIn', {
        chords: strings(data.chords).join(' '),
        notes: t.plural('count.note', num(data.notes_added) ?? 0),
        where: where(data, t),
      });
    case 'rename_track':
    case 'get_track':
    case 'create_audio_clip':
      return `"${String(data.name)}"`;
    case 'set_track_color':
      return String(data.color);
    case 'load_instrument':
    case 'load_audio_effect':
    case 'load_browser_item':
      return loadedSummary(data, t);
    case 'search_browser':
      return t.plural('count.result', length(data.items));
    case 'get_device_parameters':
      return t('sum.deviceParams', {
        device: String(data.device),
        parameters: t.plural('count.parameter', length(data.parameters)),
      });
    case 'set_device_parameter':
      return `${String(data.parameter)}: ${String(data.from)} → ${String(data.to)}`;
    case 'set_device_on':
      return t(data.on === true ? 'sum.on' : 'sum.off');
    case 'set_time_signature':
      return String(data.time_signature);
    case 'transport':
      return transportSummary(data, t);
    case 'create_scene':
      return typeof data.name === 'string' && data.name !== ''
        ? t('sum.sceneNamed', { n: (num(data.scene_index) ?? 0) + 1, name: data.name })
        : t('sum.sceneNumber', { n: (num(data.scene_index) ?? 0) + 1 });
    case 'delete_track':
      return t('sum.deleted', { name: String(data.deleted) });
    case 'set_mixer': {
      const parts = [data.volume, data.pan].filter((part) => typeof part === 'string');
      if (data.mute === true) parts.push('mute');
      if (data.solo === true) parts.push('solo');
      return parts.join(', ');
    }
    case 'get_clip':
      return num(data.note_count) === null
        ? t.plural('count.beat', num(data.length_beats) ?? 0)
        : t.plural('count.note', num(data.note_count) ?? 0);
    case 'set_clip_loop':
      return t('sum.clipLoop', { from: String(data.loop_start), to: String(data.loop_end) });
    case 'duplicate_clip_to_arrangement':
      return t('sum.barsRange', { from: String(data.from_bar), to: String(data.to_bar) });
    case 'get_arrangement': {
      const clips = (Array.isArray(data.tracks) ? data.tracks : []).reduce<number>(
        (total, track) => total + length(asData(track).clips),
        0,
      );
      return t('sum.arrangement', {
        clips: t.plural('count.clip', clips),
        end: String(data.end_bar),
      });
    }
    case 'arrange_scenes': {
      const first = asData(Array.isArray(data.sections) ? data.sections[0] : undefined);
      return t('sum.arrangeScenes', {
        sections: t.plural('count.section', length(data.sections)),
        from: String(first.from_bar),
        to: String(data.to_bar),
      });
    }
    case 'compose_song': {
      const sections = Array.isArray(data.sections) ? data.sections : [];
      const last = asData(sections[sections.length - 1]);
      return t('sum.compose', {
        sections: t.plural('count.section', sections.length),
        clips: t.plural('count.clip', num(data.clips) ?? 0),
        end: String(last.to_bar),
        seed: String(data.seed),
      });
    }
    case 'delete_arrangement_clip':
      return t('sum.deletedClip', {
        name: String(data.deleted),
        from: String(data.from_bar),
        to: String(data.to_bar),
      });
    case 'write_euclidean_rhythm':
      return t('sum.euclidean', {
        pattern: String(data.pattern),
        notes: t.plural('count.note', num(data.notes_added) ?? 0),
      });
    case 'transform_clip':
      return transformSummary(data, t);
    case 'write_clip_automation':
      return typeof data.cleared === 'string'
        ? t('sum.automationCleared', { name: data.cleared })
        : `${String(data.parameter)}: ${String(data.from)} → ${String(data.to)}`;
    case 'search_samples':
      return t.plural('count.sample', num(data.count) ?? 0);
    case 'load_sample':
      return t('sum.sampleInSimpler', { sample: String(data.sample) });
    case 'build_drum_rack':
      return t.plural('count.pad', length(data.pads));
    case 'design_sound':
      return t('sum.designSound', {
        recipe: String(data.recipe),
        instrument: String(data.instrument),
        parameters: t.plural('count.parameter', num(data.parameters_set) ?? 0),
      });
    case 'add_effects': {
      const chain = strings(data.devices).join(' → ');
      return typeof data.sidechain_from === 'string'
        ? t('sum.sidechain', { chain, from: data.sidechain_from })
        : chain;
    }
    case 'balance_mix':
      return Array.isArray(data.changed) && data.changed.length > 0
        ? t.plural('count.fader', data.changed.length)
        : t('sum.mixAlreadyBalanced');
    case 'add_transition': {
      const bar = String(data.at_bar);
      if (data.kind === 'kick_out') return t('sum.kickOut', { bar });
      if (data.kind === 'snare_roll') return t('sum.snareRoll', { bar });
      return t('sum.crash', { bar });
    }
    case 'undo':
      return t(data.undone === true ? 'sum.undone' : 'sum.nothingToUndo');
    default:
      return null;
  }
}

// Las tools devuelven avisos en inglés (los lee el modelo); en la UI se muestran en el idioma
// elegido. Un aviso que no se reconoce se muestra tal cual.
const INSTRUMENTS: Record<string, MessageKey> = {
  'a Drum Rack kit': 'hint.instrumentDrumRack',
  'a keys or synth instrument': 'hint.instrumentKeys',
  'a bass instrument': 'hint.instrumentBass',
  'an instrument or drum kit': 'hint.instrumentAny',
};

const HINTS: [RegExp, (match: RegExpExecArray, t: Translate) => string][] = [
  [
    /has no instrument yet: it will be silent until (.+?) is loaded/,
    (m, t) =>
      t('hint.noInstrument', {
        instrument: t(INSTRUMENTS[m[1] ?? ''] ?? 'hint.instrumentUnknown'),
      }),
  ],
  [
    /^(\w+) usually sits at (\d+)-(\d+) BPM; the set is at ([\d.]+) BPM/,
    (m, t) =>
      t('hint.tempo', { style: m[1] ?? '', min: m[2] ?? '', max: m[3] ?? '', tempo: m[4] ?? '' }),
  ],
];

export function localizeHint(hint: string, t: Translate): string {
  for (const [pattern, translate] of HINTS) {
    const match = pattern.exec(hint);
    if (match !== null) return translate(match, t);
  }
  return hint;
}

/** Avisos que devuelven algunas tools (por ejemplo, "el track no tiene instrumento"). */
export function resultHints(output: unknown): string[] {
  const hints = asData(output).hints;
  return Array.isArray(hints)
    ? hints.filter((hint): hint is string => typeof hint === 'string')
    : [];
}
