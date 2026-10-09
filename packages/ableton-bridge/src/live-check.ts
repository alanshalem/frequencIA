import { performance } from 'node:perf_hooks';

import { AbletonClient, type AbletonClientOptions } from './client.js';
import { AbletonError } from './errors.js';
import type { SessionInfo } from './protocol/commands.js';

/**
 * Verificación automática contra Live real (docs/manual-test-checklist.md, ítems [LOM]).
 * Cada cambio se verifica leyendo el estado y se revierte con `undo`, así el set queda
 * como estaba. Si falla un paso que modifica el set, se corta para no deshacer de más.
 */

export interface CheckResult {
  name: string;
  status: 'ok' | 'fail' | 'skipped';
  detail: string;
}

interface Step {
  name: string;
  /** Si falla, no se corren los pasos siguientes (el estado del set ya no es el esperado). */
  critical: boolean;
  run: () => Promise<string>;
}

const CHECK_TRACK = 'frequencIA check';
// Por encima de esto el agente se vuelve lento (una tool puede hacer varias llamadas).
const MAX_MEDIAN_LATENCY_MS = 500;
const CHECK_NOTES = [
  { pitch: 36, start_time: 0, duration: 0.5, velocity: 100, mute: false },
  { pitch: 38, start_time: 1, duration: 0.5, velocity: 64, mute: false },
  { pitch: 42, start_time: 1.5, duration: 0.25, velocity: 127, mute: true },
];

class CheckFailure extends Error {}

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new CheckFailure(message);
}

async function expectError(promise: Promise<unknown>, code: string): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AbletonError && error.code === code) return error.message;
    throw error;
  }
  throw new CheckFailure(`expected ${code}, the command succeeded`);
}

function trackNames(info: SessionInfo): string[] {
  return info.tracks.map((track) => track.name);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

export async function runLiveCheck(
  options: AbletonClientOptions,
  report: (result: CheckResult) => void,
): Promise<boolean> {
  const client = new AbletonClient(options);
  let initial: SessionInfo | null = null;
  let trackIndex = -1;

  const session = (): Promise<SessionInfo> => client.call('get_session_info', {});
  const undo = async (): Promise<void> => {
    check((await client.call('undo', {})).undone, 'undo reported nothing to undo');
  };
  const steps: Step[] = [
    {
      name: 'conexión, versión y capacidades',
      critical: true,
      run: async () => {
        const hello = await client.connect();
        for (const capability of ['extended_notes', 'undo_steps']) {
          check(hello.capabilities.includes(capability), `missing capability ${capability}`);
        }
        const { major, minor, bugfix } = hello.live_version;
        return `Live ${String(major)}.${String(minor)}.${String(bugfix)}, script ${hello.script_version}`;
      },
    },
    {
      name: `latencia por comando: mediana < ${String(MAX_MEDIAN_LATENCY_MS)} ms`,
      critical: false,
      run: async () => {
        const times: number[] = [];
        for (let i = 0; i < 10; i += 1) {
          const started = performance.now();
          await session();
          times.push(performance.now() - started);
        }
        const middle = Math.round(median(times));
        check(middle < MAX_MEDIAN_LATENCY_MS, `median ${String(middle)} ms`);
        return `mediana ${String(middle)} ms, máx ${String(Math.round(Math.max(...times)))} ms`;
      },
    },
    {
      name: '3 clientes en paralelo',
      critical: false,
      run: async () => {
        const clients = [0, 1, 2].map(() => new AbletonClient(options));
        try {
          await Promise.all(clients.map((other) => other.call('get_session_info', {})));
        } finally {
          for (const other of clients) other.close();
        }
        return 'todos respondieron';
      },
    },
    {
      name: 'token incorrecto → UNAUTHORIZED',
      critical: false,
      run: async () => {
        if (options.token === undefined) return 'sin token configurado (omitido)';
        const intruder = new AbletonClient({ ...options, token: 'not-the-token-0000000' });
        try {
          await expectError(intruder.connect(), 'UNAUTHORIZED');
        } finally {
          intruder.close();
        }
        return 'rechazado';
      },
    },
    {
      name: 'errores: NOT_FOUND y BAD_REQUEST',
      critical: false,
      run: async () => {
        await expectError(
          client.call('get_clip_notes', { track_index: 999, scene_index: 0 }),
          'NOT_FOUND',
        );
        const message = await expectError(client.callRaw('set_tempo', { tempo: 5 }), 'BAD_REQUEST');
        return message;
      },
    },
    {
      name: 'set_tempo y undo en un solo paso',
      critical: true,
      run: async () => {
        initial = await session();
        const original = initial.tempo;
        const target = Math.round(original) === 123 ? 124 : 123;
        await client.call('set_tempo', { tempo: target });
        check(Math.abs((await session()).tempo - target) < 1e-6, 'tempo did not change');
        await undo();
        const restored = (await session()).tempo;
        check(Math.abs(restored - original) < 1e-6, `tempo after undo: ${String(restored)}`);
        return `${String(original)} → ${String(target)} → ${String(restored)}`;
      },
    },
    {
      name: 'create_midi_track(-1) agrega al final con nombre',
      critical: true,
      run: async () => {
        check(initial !== null && initial.scenes.length > 0, 'the set needs at least one scene');
        const created = await client.call('create_midi_track', { name: CHECK_TRACK });
        trackIndex = created.track_index;
        const last = (await session()).tracks.at(-1);
        check(trackIndex === initial.tracks.length, `track_index ${String(trackIndex)}`);
        check(
          last?.name === CHECK_TRACK && last.type === 'midi',
          `last track: ${String(last?.name)}`,
        );
        return `track ${String(trackIndex)}`;
      },
    },
    {
      name: 'create_midi_clip + add_notes + get_clip_notes (MidiNoteSpecification)',
      critical: true,
      run: async () => {
        const slot = { track_index: trackIndex, scene_index: 0 };
        await client.call('create_midi_clip', { ...slot, length: 4 });
        await client.call('add_notes', { ...slot, notes: CHECK_NOTES });
        const { notes } = await client.call('get_clip_notes', slot);
        check(notes.length === CHECK_NOTES.length, `read ${String(notes.length)} notes`);
        CHECK_NOTES.forEach((expected, i) => {
          const actual = notes[i];
          check(
            actual?.pitch === expected.pitch &&
              Math.abs(actual.start_time - expected.start_time) < 1e-6 &&
              Math.abs(actual.duration - expected.duration) < 1e-6 &&
              Math.round(actual.velocity) === expected.velocity &&
              actual.mute === expected.mute,
            `note ${String(i)}: ${JSON.stringify(actual)}`,
          );
        });
        return 'pitch, tiempo, duración, velocity y mute coinciden';
      },
    },
    {
      name: 'undo de add_notes quita todas las notas en un paso',
      critical: true,
      run: async () => {
        await undo();
        const { notes } = await client.call('get_clip_notes', {
          track_index: trackIndex,
          scene_index: 0,
        });
        check(notes.length === 0, `${String(notes.length)} notes left`);
        return 'clip vacío';
      },
    },
    {
      name: 'undo de create_midi_clip',
      critical: true,
      run: async () => {
        await undo();
        await expectError(
          client.call('get_clip_notes', { track_index: trackIndex, scene_index: 0 }),
          'NOT_FOUND',
        );
        return 'slot vacío';
      },
    },
    {
      name: 'undo de create_midi_track (crear + renombrar = un paso)',
      critical: true,
      run: async () => {
        await undo();
        const names = trackNames(await session());
        check(
          initial !== null && names.length === initial.tracks.length,
          `tracks: ${names.join(', ')}`,
        );
        return 'track eliminado';
      },
    },
    {
      name: 'create_midi_track(0) inserta primero (y undo)',
      critical: true,
      run: async () => {
        const created = await client.call('create_midi_track', { index: 0, name: CHECK_TRACK });
        check(created.track_index === 0, `track_index ${String(created.track_index)}`);
        check(trackNames(await session())[0] === CHECK_TRACK, 'first track has another name');
        await undo();
        return 'ok';
      },
    },
    {
      name: 'el set quedó igual que al empezar',
      critical: true,
      run: async () => {
        const final = await session();
        check(initial !== null, 'no initial snapshot');
        check(
          JSON.stringify(trackNames(final)) === JSON.stringify(trackNames(initial)),
          `tracks: ${trackNames(final).join(', ')}`,
        );
        check(Math.abs(final.tempo - initial.tempo) < 1e-6, `tempo ${String(final.tempo)}`);
        return `${String(final.tracks.length)} tracks, ${String(final.tempo)} BPM`;
      },
    },
  ];

  let allOk = true;
  let aborted = false;
  try {
    for (const step of steps) {
      if (aborted) {
        report({ name: step.name, status: 'skipped', detail: 'omitido por un fallo anterior' });
        continue;
      }
      try {
        report({ name: step.name, status: 'ok', detail: await step.run() });
      } catch (error) {
        allOk = false;
        aborted = step.critical;
        report({ name: step.name, status: 'fail', detail: (error as Error).message });
      }
    }
  } finally {
    client.close();
  }
  return allOk;
}
