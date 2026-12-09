// Cómo se muestran las tools: nombre para el usuario y resumen del resultado en una línea.

const LABELS: Record<string, string> = {
  get_session_info: 'Leer el set',
  set_tempo: 'Cambiar tempo',
  set_time_signature: 'Cambiar compás',
  create_scene: 'Crear escena',
  transport: 'Transporte',
  create_track: 'Crear track',
  rename_track: 'Renombrar track',
  set_track_color: 'Colorear track',
  get_track: 'Leer track',
  delete_track: 'Borrar track',
  set_mixer: 'Ajustar mixer',
  create_midi_clip: 'Crear clip MIDI',
  add_notes: 'Escribir notas',
  get_clip: 'Leer clip',
  set_clip_loop: 'Cambiar loop',
  duplicate_clip_to_arrangement: 'Copiar al Arrangement',
  get_arrangement: 'Leer el Arrangement',
  arrange_scenes: 'Armar el Arrangement',
  compose_song: 'Componer un tema',
  delete_arrangement_clip: 'Borrar clip del Arrangement',
  create_audio_clip: 'Cargar audio',
  write_drum_pattern: 'Escribir batería',
  write_chord_progression: 'Escribir acordes',
  write_bassline: 'Escribir bajo',
  write_euclidean_rhythm: 'Ritmo euclidiano',
  transform_clip: 'Transformar clip',
  load_instrument: 'Cargar instrumento',
  load_audio_effect: 'Cargar efecto',
  search_browser: 'Buscar en el browser',
  load_browser_item: 'Cargar del browser',
  get_device_parameters: 'Leer parámetros',
  set_device_parameter: 'Ajustar parámetro',
  set_device_on: 'Encender/apagar device',
  write_clip_automation: 'Automatizar',
  search_samples: 'Buscar samples',
  load_sample: 'Cargar sample',
  build_drum_rack: 'Armar Drum Rack',
  design_sound: 'Diseñar sonido',
  add_effects: 'Agregar efectos',
  balance_mix: 'Balancear la mezcla',
  add_transition: 'Agregar transición',
  undo: 'Deshacer',
};

export function toolLabel(name: string): string {
  return LABELS[name] ?? name;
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

const plural = (count: number, one: string, many: string): string =>
  `${String(count)} ${count === 1 ? one : many}`;

const scene = (data: Data): string => `escena ${String((num(data.scene_index) ?? 0) + 1)}`;

/** Dónde quedó un clip nuevo: un slot de Session o un compás del Arrangement. */
const where = (data: Data): string =>
  num(data.start_bar) === null
    ? `la ${scene(data)}`
    : `el compás ${String(num(data.start_bar))} del Arrangement`;

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function loadedSummary(data: Data): string {
  if (data.loaded === false) {
    return `${plural(Array.isArray(data.candidates) ? data.candidates.length : 0, 'opción', 'opciones')} para elegir`;
  }
  return `${String(data.loaded)} cargado`;
}

function transportSummary(data: Data): string {
  if (num(data.from_bar) !== null) {
    return `Reproduciendo el Arrangement desde el compás ${String(num(data.from_bar))}`;
  }
  if (typeof data.playing === 'boolean') return data.playing ? 'Reproduciendo' : 'Detenido';
  if (typeof data.view === 'string') {
    return data.view === 'arrangement' ? 'Vista Arrangement' : 'Vista Session';
  }
  if (num(data.position_bar) !== null) return `En el compás ${String(num(data.position_bar))}`;
  if (data.loop === false) return 'Loop apagado';
  if (typeof data.loop === 'object' && data.loop !== null) {
    const loop = asData(data.loop);
    const from = num(loop.from_bar) ?? 1;
    return `Loop en los compases ${String(from)}–${String(from + (num(loop.bars) ?? 0))}`;
  }
  if (num(data.fired_scene) !== null)
    return `Escena ${String((num(data.fired_scene) ?? 0) + 1)} lanzada`;
  if (num(data.stopped_track) !== null) {
    return `Clips parados en el track ${String((num(data.stopped_track) ?? 0) + 1)}`;
  }
  const clip = asData(data.fired_clip);
  return `Clip lanzado (track ${String((num(clip.track_index) ?? 0) + 1)}, ${scene(clip)})`;
}

function transformSummary(data: Data): string {
  const parts: string[] = [];
  const semitones = num(data.transposed);
  if (semitones !== null) parts.push(`${semitones > 0 ? '+' : ''}${String(semitones)} semitonos`);
  if (typeof data.quantized === 'string') parts.push(`cuantizado ${data.quantized}`);
  if (typeof data.groove === 'string') parts.push(`groove ${data.groove}`);
  if (num(data.humanize_seed) !== null) parts.push('humanizado');
  return parts.join(', ');
}

export function summarizeResult(name: string, output: unknown): string | null {
  const data = asData(output);
  switch (name) {
    case 'get_session_info': {
      const tracks = Array.isArray(data.tracks) ? data.tracks.length : 0;
      return `${plural(tracks, 'track', 'tracks')}, ${String(data.tempo)} BPM`;
    }
    case 'set_tempo':
      return `${String(data.tempo)} BPM`;
    case 'create_track':
      return num(data.return_index) === null
        ? `"${String(data.name)}" en la posición ${String((num(data.track_index) ?? 0) + 1)}`
        : `Return "${String(data.name)}"`;
    case 'create_midi_clip':
      return `${plural(num(data.bars) ?? 0, 'compás', 'compases')} en ${where(data)}`;
    case 'add_notes':
      return num(data.removed) === null
        ? plural(num(data.added) ?? 0, 'nota agregada', 'notas agregadas')
        : `${plural(num(data.added) ?? 0, 'nota', 'notas')} (reemplazadas)`;
    case 'write_drum_pattern':
      return `${String(data.style)}, ${plural(num(data.bars) ?? 0, 'compás', 'compases')}, ${plural(num(data.notes_added) ?? 0, 'nota', 'notas')} en ${where(data)}`;
    case 'write_chord_progression':
    case 'write_bassline':
      return `${strings(data.chords).join(' ')}, ${plural(num(data.notes_added) ?? 0, 'nota', 'notas')} en ${where(data)}`;
    case 'rename_track':
      return `"${String(data.name)}"`;
    case 'set_track_color':
      return String(data.color);
    case 'load_instrument':
    case 'load_audio_effect':
    case 'load_browser_item':
      return loadedSummary(data);
    case 'search_browser':
      return plural(Array.isArray(data.items) ? data.items.length : 0, 'resultado', 'resultados');
    case 'get_device_parameters':
      return `${String(data.device)}: ${plural(Array.isArray(data.parameters) ? data.parameters.length : 0, 'parámetro', 'parámetros')}`;
    case 'set_device_parameter':
      return `${String(data.parameter)}: ${String(data.from)} → ${String(data.to)}`;
    case 'set_device_on':
      return data.on === true ? 'Encendido' : 'Apagado';
    case 'set_time_signature':
      return String(data.time_signature);
    case 'transport':
      return transportSummary(data);
    case 'create_scene':
      return `Escena ${String((num(data.scene_index) ?? 0) + 1)}${typeof data.name === 'string' && data.name !== '' ? ` "${data.name}"` : ''}`;
    case 'delete_track':
      return `"${String(data.deleted)}" borrado`;
    case 'get_track':
      return `"${String(data.name)}"`;
    case 'set_mixer': {
      const parts = [data.volume, data.pan].filter((part) => typeof part === 'string');
      if (data.mute === true) parts.push('mute');
      if (data.solo === true) parts.push('solo');
      return parts.join(', ');
    }
    case 'get_clip':
      return num(data.note_count) === null
        ? plural(num(data.length_beats) ?? 0, 'beat', 'beats')
        : plural(num(data.note_count) ?? 0, 'nota', 'notas');
    case 'set_clip_loop':
      return `Loop ${String(data.loop_start)}–${String(data.loop_end)} beats`;
    case 'duplicate_clip_to_arrangement':
      return `Compás ${String(data.from_bar)} a ${String(data.to_bar)}`;
    case 'get_arrangement': {
      const clips = (Array.isArray(data.tracks) ? data.tracks : []).reduce<number>(
        (total, track) => {
          const list = asData(track).clips;
          return total + (Array.isArray(list) ? list.length : 0);
        },
        0,
      );
      return `${plural(clips, 'clip', 'clips')}, hasta el compás ${String(data.end_bar)}`;
    }
    case 'arrange_scenes': {
      const sections = Array.isArray(data.sections) ? data.sections.length : 0;
      const first = asData(Array.isArray(data.sections) ? data.sections[0] : undefined);
      return `${plural(sections, 'sección', 'secciones')}, compás ${String(first.from_bar)} a ${String(data.to_bar)}`;
    }
    case 'compose_song': {
      const sections = Array.isArray(data.sections) ? data.sections : [];
      const last = asData(sections[sections.length - 1]);
      return `${plural(sections.length, 'sección', 'secciones')}, ${plural(num(data.clips) ?? 0, 'clip', 'clips')}, hasta el compás ${String(last.to_bar)} · seed ${String(data.seed)}`;
    }
    case 'delete_arrangement_clip':
      return `"${String(data.deleted)}" borrado (compás ${String(data.from_bar)} a ${String(data.to_bar)})`;
    case 'create_audio_clip':
      return `"${String(data.name)}"`;
    case 'write_euclidean_rhythm':
      return `${String(data.pattern)} · ${plural(num(data.notes_added) ?? 0, 'nota', 'notas')}`;
    case 'transform_clip':
      return transformSummary(data);
    case 'write_clip_automation':
      return typeof data.cleared === 'string'
        ? `${data.cleared}: automatización borrada`
        : `${String(data.parameter)}: ${String(data.from)} → ${String(data.to)}`;
    case 'search_samples':
      return plural(num(data.count) ?? 0, 'sample', 'samples');
    case 'load_sample':
      return `${String(data.sample)} en Simpler`;
    case 'build_drum_rack':
      return plural(Array.isArray(data.pads) ? data.pads.length : 0, 'pad', 'pads');
    case 'design_sound':
      return `${String(data.recipe)} en ${String(data.instrument)} (${plural(num(data.parameters_set) ?? 0, 'parámetro', 'parámetros')})`;
    case 'add_effects': {
      const chain = strings(data.devices).join(' → ');
      return typeof data.sidechain_from === 'string'
        ? `${chain}, sidechain desde "${data.sidechain_from}"`
        : chain;
    }
    case 'balance_mix':
      return Array.isArray(data.changed) && data.changed.length > 0
        ? plural(data.changed.length, 'fader ajustado', 'faders ajustados')
        : 'Los faders ya estaban bien';
    case 'add_transition': {
      const bar = String(data.at_bar);
      if (data.kind === 'kick_out') return `Sin kick antes del compás ${bar}`;
      if (data.kind === 'snare_roll') return `Redoble antes del compás ${bar}`;
      return `Crash en el compás ${bar}`;
    }
    case 'undo':
      return data.undone === true ? 'Deshecho en Live' : 'No había nada para deshacer';
    default:
      return null;
  }
}

// Las tools devuelven avisos en inglés (los lee el modelo); en la UI se muestran traducidos.
const INSTRUMENTS: Record<string, string> = {
  'a Drum Rack kit': 'un kit de Drum Rack',
  'a keys or synth instrument': 'un instrumento de teclado o sintetizador',
  'a bass instrument': 'un instrumento de bajo',
  'an instrument or drum kit': 'un instrumento o un kit de batería',
};

const HINTS: [RegExp, (match: RegExpExecArray) => string][] = [
  [
    /has no instrument yet: it will be silent until (.+?) is loaded/,
    (m) =>
      `El track todavía no tiene instrumento: no va a sonar hasta que cargues ${INSTRUMENTS[m[1] ?? ''] ?? 'uno'}.`,
  ],
  [
    /^(\w+) usually sits at (\d+)-(\d+) BPM; the set is at ([\d.]+) BPM/,
    (m) =>
      `${m[1] ?? ''} suele ir entre ${m[2] ?? ''} y ${m[3] ?? ''} BPM; el set está a ${m[4] ?? ''} BPM.`,
  ],
];

export function localizeHint(hint: string): string {
  for (const [pattern, translate] of HINTS) {
    const match = pattern.exec(hint);
    if (match !== null) return translate(match);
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
