// Cómo se muestran las tools: nombre para el usuario y resumen del resultado en una línea.

const LABELS: Record<string, string> = {
  get_session_info: 'Leer el set',
  set_tempo: 'Cambiar tempo',
  create_midi_track: 'Crear track MIDI',
  create_midi_clip: 'Crear clip MIDI',
  add_notes: 'Agregar notas',
  get_clip_notes: 'Leer notas',
  write_drum_pattern: 'Escribir batería',
  write_chord_progression: 'Escribir acordes',
  write_bassline: 'Escribir bajo',
  rename_track: 'Renombrar track',
  set_track_color: 'Colorear track',
  load_instrument: 'Cargar instrumento',
  load_audio_effect: 'Cargar efecto',
  search_browser: 'Buscar en el browser',
  load_browser_item: 'Cargar del browser',
  get_device_parameters: 'Leer parámetros',
  set_device_parameter: 'Ajustar parámetro',
  set_device_on: 'Encender/apagar device',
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

export function summarizeResult(name: string, output: unknown): string | null {
  const data = asData(output);
  switch (name) {
    case 'get_session_info': {
      const tracks = Array.isArray(data.tracks) ? data.tracks.length : 0;
      return `${plural(tracks, 'track', 'tracks')}, ${String(data.tempo)} BPM`;
    }
    case 'set_tempo':
      return `${String(data.tempo)} BPM`;
    case 'create_midi_track':
      return `"${String(data.name)}" en la posición ${String((num(data.track_index) ?? 0) + 1)}`;
    case 'create_midi_clip':
      return `${plural(num(data.bars) ?? 0, 'compás', 'compases')} en la escena ${String((num(data.scene_index) ?? 0) + 1)}`;
    case 'add_notes':
      return plural(num(data.added) ?? 0, 'nota agregada', 'notas agregadas');
    case 'get_clip_notes':
      return plural(num(data.note_count) ?? 0, 'nota', 'notas');
    case 'write_drum_pattern':
      return `${String(data.style)}, ${plural(num(data.bars) ?? 0, 'compás', 'compases')}, ${plural(num(data.notes_added) ?? 0, 'nota', 'notas')} en la escena ${String((num(data.scene_index) ?? 0) + 1)}`;
    case 'write_chord_progression':
    case 'write_bassline':
      return `${strings(data.chords).join(' ')}, ${plural(num(data.notes_added) ?? 0, 'nota', 'notas')} en la ${scene(data)}`;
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
