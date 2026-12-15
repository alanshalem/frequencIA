import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';

const PROBE_SETTLE_MS = 1500;

import { AbletonClient, type AbletonClientOptions } from './client.js';
import { AbletonError } from './errors.js';
import type { CommandResult, HelloResult, SessionInfo } from './protocol/commands.js';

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

/** El paso no se puede correr en este Live (falta algo instalado): se informa, no falla. */
class CheckSkipped extends Error {}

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

/** WAV mono de 16 bits con medio segundo de silencio (para probar create_audio_clip). */
function writeSilentWav(path: string): void {
  const rate = 44100;
  const samples = rate / 2;
  const data = samples * 2;
  const wav = Buffer.alloc(44 + data);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + data, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(data, 40);
  writeFileSync(path, wav);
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
  let hello: HelloResult | null = null;
  let deviceInserted = false;

  const session = (): Promise<SessionInfo> => client.call('get_session_info', {});
  const undo = async (): Promise<void> => {
    check((await client.call('undo', {})).undone, 'undo reported nothing to undo');
  };
  const devices = async (): Promise<string[]> =>
    ((await session()).tracks[trackIndex]?.devices ?? []).map((device) => device.name);
  const parametersOf = async (
    deviceIndex: number,
  ): Promise<CommandResult<'get_device_parameters'>['parameters']> =>
    (
      await client.call('get_device_parameters', {
        track_index: trackIndex,
        device_index: deviceIndex,
      })
    ).parameters;
  const parameters = async (): Promise<CommandResult<'get_device_parameters'>['parameters']> =>
    (await client.call('get_device_parameters', { track_index: trackIndex, device_index: 0 }))
      .parameters;
  const deviceSteps: Step[] = [
    {
      name: 'rename_track y set_track_color (y undo de cada uno)',
      critical: true,
      run: async () => {
        await client.call('rename_track', { track_index: trackIndex, name: `${CHECK_TRACK} 2` });
        check(trackNames(await session())[trackIndex] === `${CHECK_TRACK} 2`, 'not renamed');
        await undo();
        check(trackNames(await session())[trackIndex] === CHECK_TRACK, 'rename not undone');
        const original = (await session()).tracks[trackIndex]?.color;
        const target = original === '#10A4EE' ? '#FF3636' : '#10A4EE';
        const { color } = await client.call('set_track_color', {
          track_index: trackIndex,
          color: target,
        });
        check(color !== original, `color did not change (${String(original)})`);
        await undo();
        const restored = (await session()).tracks[trackIndex]?.color;
        check(restored === original, `color after undo: ${String(restored)}`);
        return `color ${String(original)} → ${color} (Live ajusta a su paleta) → ${String(restored)}`;
      },
    },
    {
      name: 'insert_device("Operator")',
      critical: false,
      run: async () => {
        if (hello?.capabilities.includes('insert_device') !== true) {
          return 'Live sin insert_device (omitido)';
        }
        const inserted = await client.call('insert_device', {
          track_index: trackIndex,
          device_name: 'Operator',
        });
        deviceInserted = true;
        check((await devices()).join() === 'Operator', `devices: ${(await devices()).join()}`);
        return `${inserted.name} (${inserted.class_name}) en ${String(inserted.device_index)}`;
      },
    },
    {
      name: 'set_device_parameter por valor y por texto de Live (y undo)',
      critical: true,
      run: async () => {
        if (!deviceInserted) return 'sin device (omitido)';
        const continuous = (await parameters()).filter(
          (parameter) => !parameter.is_quantized && parameter.is_enabled,
        );
        // Preferir uno en Hz: es el caso difícil (escala exponencial, "Hz" ↔ "kHz").
        const target =
          continuous.find((parameter) => parameter.name === 'Filter Freq') ?? continuous[0];
        check(target !== undefined, 'no continuous parameter');
        const slot = { track_index: trackIndex, device_index: 0, parameter_index: target.index };
        const middle = target.min + (target.max - target.min) * 0.3;
        const moved = await client.call('set_device_parameter', { ...slot, value: middle });
        const back = await client.call('set_device_parameter', {
          ...slot,
          display_value: target.display,
        });
        const tolerance = (target.max - target.min) * 0.01;
        check(
          Math.abs(back.value - target.value) <= tolerance,
          `"${target.display}" → ${String(back.value)} (expected ${String(target.value)})`,
        );
        await undo();
        const afterUndo = (await parameters())[target.index];
        check(
          afterUndo?.display === moved.display,
          `after one undo: ${String(afterUndo?.display)}`,
        );
        await undo();
        check((await parameters())[target.index]?.display === target.display, 'not restored');
        return `${target.name}: ${target.display} → ${moved.display} → "${target.display}" ok`;
      },
    },
    {
      name: 'parámetro con opciones por nombre (y undo)',
      critical: true,
      run: async () => {
        if (!deviceInserted) return 'sin device (omitido)';
        const target = (await parameters()).find(
          (parameter) =>
            parameter.is_quantized &&
            parameter.is_enabled &&
            parameter.name !== 'Device On' &&
            (parameter.options?.length ?? 0) > 2,
        );
        if (target === undefined) return 'Operator sin parámetros con opciones (omitido)';
        const option = target.options?.find((candidate) => candidate !== target.display) ?? '';
        const changed = await client.call('set_device_parameter', {
          track_index: trackIndex,
          device_index: 0,
          parameter_index: target.index,
          display_value: option,
        });
        check(changed.display === option, `display ${changed.display}`);
        await undo();
        check((await parameters())[target.index]?.display === target.display, 'not restored');
        return `${target.name}: ${target.display} → ${option} → ${target.display}`;
      },
    },
    {
      name: 'set_device_on(false) (y undo)',
      critical: true,
      run: async () => {
        if (!deviceInserted) return 'sin device (omitido)';
        await client.call('set_device_on', { track_index: trackIndex, device_index: 0, on: false });
        const isOn = async (): Promise<number | undefined> =>
          (await parameters()).find((parameter) => parameter.name === 'Device On')?.value;
        check((await isOn()) === 0, 'device still on');
        await undo();
        check((await isOn()) === 1, 'device still off after undo');
        return 'apagado y vuelto a encender';
      },
    },
    {
      name: 'undo de insert_device',
      critical: true,
      run: async () => {
        if (!deviceInserted) return 'sin device (omitido)';
        await undo();
        check((await devices()).length === 0, `devices: ${(await devices()).join()}`);
        return 'track sin devices';
      },
    },
    {
      name: 'browser_search("Operator") + load_browser_item (y undo)',
      critical: true,
      run: async () => {
        let found: CommandResult<'browser_search'> | null = null;
        // El índice del browser se arma de a poco en el hilo de Live: reintentar unos segundos.
        for (let attempt = 0; attempt < 20; attempt += 1) {
          found = await client.call('browser_search', {
            query: 'Operator',
            category: 'instruments',
          });
          if (found.items.some((item) => item.is_device) || found.complete) break;
        }
        const item = found?.items.find((candidate) => candidate.is_device);
        check(item !== undefined, `no Operator device (indexed ${String(found?.indexed)})`);
        const loaded = await client.call('load_browser_item', {
          track_index: trackIndex,
          uri: item.uri,
        });
        check((await devices()).length === 1, `devices: ${(await devices()).join()}`);
        await undo();
        check((await devices()).length === 0, `after undo: ${(await devices()).join()}`);
        return `${loaded.loaded} desde ${item.path || item.category}, índice de ${String(found?.indexed)} ítems`;
      },
    },
  ];
  const slot = (): { track_index: number; scene_index: number } => ({
    track_index: trackIndex,
    scene_index: 0,
  });
  const undoAndCheck = async (what: string, ok: () => Promise<boolean>): Promise<void> => {
    await undo();
    check(await ok(), `${what} after undo`);
  };
  const mixSteps: Step[] = [
    {
      name: 'set_time_signature 3/4 (y undo)',
      critical: true,
      run: async () => {
        const before = (await session()).time_signature;
        await client.call('set_time_signature', { numerator: 3, denominator: 4 });
        const changed = (await session()).time_signature;
        check(changed.numerator === 3 && changed.denominator === 4, JSON.stringify(changed));
        await undoAndCheck('time signature', async () => {
          const now = (await session()).time_signature;
          return now.numerator === before.numerator && now.denominator === before.denominator;
        });
        return `${String(before.numerator)}/${String(before.denominator)} → 3/4 → igual`;
      },
    },
    {
      name: 'set_playback: play y stop',
      critical: false,
      run: async () => {
        const waitFor = async (playing: boolean): Promise<boolean> => {
          for (let i = 0; i < 30; i += 1) {
            if ((await session()).is_playing === playing) return true;
            await sleep(100);
          }
          return false;
        };
        await client.call('set_playback', { playing: true });
        const started = await waitFor(true);
        await client.call('set_playback', { playing: false });
        check(started, 'the transport did not start');
        check(await waitFor(false), 'the transport did not stop');
        return 'arrancó y paró';
      },
    },
    {
      name: 'create_scene con nombre y fire_scene lanza sus clips (y undo)',
      critical: true,
      run: async () => {
        const count = (await session()).scenes.length;
        const created = await client.call('create_scene', { name: CHECK_TRACK });
        check(created.scene_index === count, `scene_index ${String(created.scene_index)}`);
        check((await session()).scenes.at(-1)?.name === CHECK_TRACK, 'scene name');
        // Live no arranca nada al lanzar una escena vacía: se le pone un clip.
        const sceneSlot = { track_index: trackIndex, scene_index: created.scene_index };
        await client.call('create_midi_clip', { ...sceneSlot, length: 4 });
        await client.call('fire_scene', { scene_index: created.scene_index });
        let playing = false;
        for (let i = 0; i < 40 && !playing; i += 1) {
          playing = (await client.call('get_clip', sceneSlot)).is_playing;
          if (!playing) await sleep(100);
        }
        await client.call('stop_clip', { track_index: trackIndex });
        await client.call('set_playback', { playing: false });
        await undo();
        await undoAndCheck('scenes', async () => (await session()).scenes.length === count);
        check(playing, 'the scene clip did not start');
        return `escena ${String(created.scene_index + 1)} creada, lanzada, parada y deshecha`;
      },
    },
    {
      name: 'set_mixer: volumen y paneo como los muestra Live, un paso de undo',
      critical: true,
      run: async () => {
        const before = (await client.call('get_track', { track_index: trackIndex })).mixer;
        const changed = await client.call('set_mixer', {
          track_index: trackIndex,
          volume: '-6 dB',
          pan: -0.5,
        });
        check(/^-6(\.0+)? dB$/.test(changed.volume), `volume ${changed.volume}`);
        check(changed.pan === '25L', `pan ${changed.pan}`);
        await undoAndCheck('mixer', async () => {
          const now = (await client.call('get_track', { track_index: trackIndex })).mixer;
          return now.volume === before.volume && now.pan === before.pan;
        });
        return `${before.volume}, ${before.pan} → ${changed.volume}, ${changed.pan} → igual`;
      },
    },
    {
      name: 'set_mixer: send a "-12 dB" y mute (y undo)',
      critical: true,
      run: async () => {
        const before = (await client.call('get_track', { track_index: trackIndex })).mixer;
        if (before.sends.length === 0) return 'el set no tiene returns (omitido)';
        const changed = await client.call('set_mixer', {
          track_index: trackIndex,
          sends: [{ index: 0, level: '-12 dB' }],
          mute: true,
        });
        check(/^-12(\.0+)? dB$/.test(changed.sends[0]?.level ?? ''), JSON.stringify(changed));
        check(changed.mute === true, 'mute');
        await undoAndCheck('send', async () => {
          const now = (await client.call('get_track', { track_index: trackIndex })).mixer;
          return now.sends[0]?.level === before.sends[0]?.level && now.mute === before.mute;
        });
        return `send ${before.sends[0]?.return_name ?? ''}: ${before.sends[0]?.level ?? ''} → ${changed.sends[0]?.level ?? ''}`;
      },
    },
    {
      name: 'clip: get_clip, set_clip_loop y replace_notes (y undo)',
      critical: true,
      run: async () => {
        await client.call('create_midi_clip', { ...slot(), length: 16, notes: CHECK_NOTES });
        const clip = await client.call('get_clip', slot());
        check(clip.loop_end === 16 && clip.note_count === CHECK_NOTES.length, JSON.stringify(clip));
        const loop = await client.call('set_clip_loop', { ...slot(), loop_start: 4, loop_end: 8 });
        check(loop.loop_start === 4 && loop.loop_end === 8, JSON.stringify(loop));
        await undoAndCheck(
          'loop',
          async () => (await client.call('get_clip', slot())).loop_end === 16,
        );
        const replaced = await client.call('replace_notes', {
          ...slot(),
          notes: [{ pitch: 60, start_time: 0, duration: 1 }],
        });
        check(replaced.removed === 3 && replaced.added === 1, JSON.stringify(replaced));
        await undoAndCheck(
          'notes',
          async () => (await client.call('get_clip', slot())).note_count === CHECK_NOTES.length,
        );
        return 'loop 4–8 y notas reemplazadas, todo deshecho';
      },
    },
    {
      name: 'set_clip_envelope (rampa de volumen) y clear_clip_envelope (y undo)',
      critical: true,
      run: async () => {
        const written = await client.call('set_clip_envelope', {
          ...slot(),
          parameter: { mixer: 'volume' },
          points: [
            { time: 0, display_value: '-24 dB' },
            { time: 8, display_value: '0 dB' },
          ],
        });
        check(written.steps > 0, JSON.stringify(written));
        await client.call('clear_clip_envelope', { ...slot(), parameter: { mixer: 'volume' } });
        await undo();
        await undo();
        return `${written.parameter}: ${written.first} → ${written.last} en ${String(written.steps)} escalones`;
      },
    },
    {
      name: 'duplicate_clip_to_arrangement en el compás 5 (y undo)',
      critical: true,
      run: async () => {
        if (hello?.capabilities.includes('arrangement') !== true) return 'sin capacidad (omitido)';
        const arrangement = async (): Promise<number> =>
          (await client.call('get_track', { track_index: trackIndex })).arrangement_clips.length;
        const before = await arrangement();
        const placed = await client.call('duplicate_clip_to_arrangement', { ...slot(), time: 16 });
        check(placed.start_time === 16 && placed.end_time === 32, JSON.stringify(placed));
        check((await arrangement()) === before + 1, 'no arrangement clip');
        await undoAndCheck('arrangement', async () => (await arrangement()) === before);
        return `beats ${String(placed.start_time)}–${String(placed.end_time)}`;
      },
    },
    {
      name: 'Arrangement: create_arrangement_clip, edición por arrangement_index y delete (y undo)',
      critical: true,
      run: async () => {
        if (hello?.capabilities.includes('arrangement') !== true) return 'sin capacidad (omitido)';
        const clips = async (): Promise<{ start_time: number; name: string }[]> => {
          const { tracks } = await client.call('get_arrangement', {});
          return tracks[trackIndex]?.clips ?? [];
        };
        const before = (await clips()).length;
        let created;
        try {
          created = await client.call('create_arrangement_clip', {
            track_index: trackIndex,
            time: 32,
            length: 8,
            name: 'check',
            notes: CHECK_NOTES,
          });
        } catch (error) {
          if (error instanceof AbletonError && error.code === 'UNSUPPORTED') {
            return `sin API (omitido): ${error.message}`;
          }
          throw error;
        }
        check(
          created.start_time === 32 && created.end_time === 40 && created.notes_added === 3,
          JSON.stringify(created),
        );
        const ref = { track_index: trackIndex, arrangement_index: created.arrangement_index };
        const detail = await client.call('get_clip', ref);
        check(detail.scene_index === null && detail.note_count === 3, JSON.stringify(detail));
        // Nunca pisa: un clip encima del anterior falla sin tocar el set.
        await expectError(
          client.call('create_arrangement_clip', { track_index: trackIndex, time: 36, length: 4 }),
          'BAD_REQUEST',
        );
        check((await clips()).length === before + 1, 'the overlapping clip was created');
        // TODO(verify-lom): ¿un comando que falla deja un paso de undo vacío? Se mide: si este
        // undo se lleva el clip, no lo deja (y se vuelve a crear).
        await undo();
        const emptyStep = (await clips()).length === before + 1;
        if (emptyStep) {
          check(
            (await client.call('get_clip', ref)).note_count === 3,
            'the clip changed after undoing the failed command',
          );
        } else {
          await client.call('create_arrangement_clip', {
            track_index: trackIndex,
            time: 32,
            length: 8,
            name: 'check',
            notes: CHECK_NOTES,
          });
        }
        await client.call('replace_notes', {
          ...ref,
          notes: [{ pitch: 60, start_time: 0, duration: 1 }],
        });
        await undoAndCheck(
          'arrangement notes',
          async () => (await client.call('get_clip', ref)).note_count === 3,
        );
        // Mover = copiar y borrar el original (dos pasos de undo).
        await client.call('duplicate_clip_to_arrangement', { ...ref, time: 48 });
        const deleted = await client.call('delete_arrangement_clip', ref);
        const moved = await clips();
        check(
          deleted.start_time === 32 &&
            moved.length === before + 1 &&
            moved.some((clip) => clip.start_time === 48),
          JSON.stringify(moved),
        );
        await undo();
        await undo();
        await undoAndCheck('arrangement clip', async () => (await clips()).length === before);
        return (
          'clip en el compás 9 con notas, superposición rechazada ' +
          `(${emptyStep ? 'deja' : 'no deja'} un paso de undo vacío), movido al 13, todo deshecho`
        );
      },
    },
    {
      name: 'automatización en un clip del Arrangement (pasa por Session) (y undo)',
      critical: true,
      run: async () => {
        if (hello?.capabilities.includes('arrangement') !== true) return 'sin capacidad (omitido)';
        const before = await client.call('get_arrangement', {});
        const clipsBefore = before.tracks[trackIndex]?.clips.length ?? 0;
        const scenesBefore = (await session()).scenes.length;
        const created = await client.call('create_arrangement_clip', {
          track_index: trackIndex,
          time: 64,
          length: 8,
          name: 'auto',
          notes: CHECK_NOTES,
        });
        const ref = { track_index: trackIndex, arrangement_index: created.arrangement_index };
        const volume = await client.call('set_clip_envelope', {
          ...ref,
          parameter: { mixer: 'volume' },
          points: [
            { time: 0, display_value: '-24 dB' },
            { time: 8, display_value: '0 dB' },
          ],
        });
        // La segunda curva conserva la primera (Live no deja leerlas: el script las recuerda).
        const pan = await client.call('set_clip_envelope', {
          ...ref,
          parameter: { mixer: 'pan' },
          points: [{ time: 0, value: -0.5 }],
        });
        // ¿Suenan las dos? Se reproduce el clip (el track no tiene instrumento: no suena nada) y
        // se leen el fader y el paneo, que la automatización mueve. Play desde la posición:
        // start_playing arrancaría desde el marcador de inicio.
        const position = (await client.call('get_arrangement', {})).current_time;
        // Play arranca desde el marcador de inicio: se arranca y después se salta al clip.
        await client.call('set_playback', { playing: true });
        await sleep(100);
        await client.call('set_arrangement', { time: 64, back_to_arrangement: true });
        let mixer = (await client.call('get_track', { track_index: trackIndex })).mixer;
        for (
          let i = 0;
          i < 20 && !(Number.parseFloat(mixer.volume) < -6 && mixer.pan !== 'C');
          i += 1
        ) {
          await sleep(100);
          mixer = (await client.call('get_track', { track_index: trackIndex })).mixer;
        }
        await client.call('set_playback', { playing: false });
        await client.call('set_arrangement', { time: position });
        const fader = mixer.volume;
        const sounds = Number.parseFloat(mixer.volume) < -6 && mixer.pan !== 'C';
        const after = await client.call('get_arrangement', {});
        const clip = after.tracks[trackIndex]?.clips.find((c) => c.start_time === 64);
        check(clip?.end_time === 72 && clip.name === 'auto', JSON.stringify(clip));
        const notes = await client.call('get_clip_notes', {
          track_index: trackIndex,
          arrangement_index: clip.arrangement_index,
        });
        check(notes.notes.length === CHECK_NOTES.length, `notes ${String(notes.notes.length)}`);
        check((await session()).scenes.length === scenesBefore, 'a temporary scene was left');
        check(sounds, `the copied clip does not play both curves (${fader}, ${mixer.pan})`);
        check(
          volume.kept_envelopes === 0 && pan.kept_envelopes === 1,
          `kept envelopes ${String(volume.kept_envelopes)} → ${String(pan.kept_envelopes)}`,
        );
        // Crear + dos curvas = 3 pasos de undo; se cuentan para que un paso de más se vea.
        const count = async (): Promise<number> =>
          (await client.call('get_arrangement', {})).tracks[trackIndex]?.clips.length ?? 0;
        let steps = 0;
        while ((await count()) !== clipsBefore) {
          check(steps < 6, 'the Arrangement clip is still there after 6 undos');
          await undo();
          steps += 1;
        }
        check(
          steps === 3,
          `creating and automating twice took ${String(steps)} undo steps (expected 3)`,
        );
        return (
          `volumen (${String(volume.steps)} escalones) y paneo en el compás 17; ` +
          `al reproducir suenan las dos curvas (volumen ${fader}, paneo ${mixer.pan}); ` +
          'notas y nombre intactos; 3 pasos de undo'
        );
      },
    },
    {
      name: 'set_arrangement: vista, loop y posición (y se restauran)',
      critical: false,
      run: async () => {
        // Live aplica `loop` y la posición en el tick siguiente: se espera a leerlos aplicados.
        const settled = async (
          ok: (state: CommandResult<'get_arrangement'>) => boolean,
        ): Promise<CommandResult<'get_arrangement'>> => {
          let state = await client.call('get_arrangement', {});
          for (let i = 0; i < 20 && !ok(state); i += 1) {
            await sleep(100);
            state = await client.call('get_arrangement', {});
          }
          return state;
        };
        const initial = await client.call('get_arrangement', {});
        const same = (a: number, b: number): boolean => Math.abs(a - b) < 1e-3;
        try {
          await client.call('set_arrangement', {
            view: 'arrangement',
            time: 64,
            loop_start: 64,
            loop_length: 16,
            loop_enabled: true,
          });
          const changed = await settled(
            (state) => state.loop.enabled && same(state.current_time, 64),
          );
          check(
            changed.view === 'arrangement' &&
              changed.loop.enabled &&
              same(changed.loop.start, 64) &&
              same(changed.loop.length, 16) &&
              same(changed.current_time, 64),
            JSON.stringify(changed),
          );
        } finally {
          await client.call('set_arrangement', {
            ...(initial.view === null ? {} : { view: initial.view }),
            time: initial.current_time,
            loop_start: initial.loop.start,
            loop_length: initial.loop.length,
            loop_enabled: initial.loop.enabled,
          });
        }
        const restored = await settled(
          (state) =>
            state.loop.enabled === initial.loop.enabled &&
            same(state.current_time, initial.current_time),
        );
        check(
          restored.view === initial.view &&
            restored.loop.enabled === initial.loop.enabled &&
            same(restored.loop.start, initial.loop.start) &&
            same(restored.loop.length, initial.loop.length) &&
            same(restored.current_time, initial.current_time),
          `not restored: ${JSON.stringify(restored)}`,
        );
        return `vista ${String(initial.view)} → arrangement, loop 64+16, posición 64; restaurado`;
      },
    },
    {
      name: 'fire_clip y stop_clip',
      critical: false,
      run: async () => {
        await client.call('fire_clip', slot());
        let playing = false;
        for (let i = 0; i < 40 && !playing; i += 1) {
          playing = (await client.call('get_clip', slot())).is_playing;
          if (!playing) await sleep(100);
        }
        await client.call('stop_clip', { track_index: trackIndex });
        await client.call('set_playback', { playing: false });
        check(playing, 'the clip did not start');
        return 'sonó (sin instrumento: en silencio) y paró';
      },
    },
    {
      name: 'undo del clip de prueba',
      critical: true,
      run: async () => {
        await undo();
        await expectError(client.call('get_clip', slot()), 'NOT_FOUND');
        return 'slot vacío';
      },
    },
    {
      name: 'create_audio_track + create_audio_clip desde un WAV (y undo)',
      critical: true,
      run: async () => {
        if (hello?.capabilities.includes('audio_clips') !== true) return 'sin capacidad (omitido)';
        const wav = join(tmpdir(), 'frequencia-check.wav');
        writeSilentWav(wav);
        const count = (await session()).tracks.length;
        const audio = await client.call('create_audio_track', { name: `${CHECK_TRACK} audio` });
        try {
          const clip = await client.call('create_audio_clip', {
            track_index: audio.track_index,
            file_path: wav,
            scene_index: 0,
          });
          check(clip.name === 'frequencia-check', `clip ${clip.name}`);
          await undo();
          return `"${clip.name}" en un slot, ${clip.length.toFixed(2)} beats`;
        } finally {
          await undo();
          check((await session()).tracks.length === count, 'audio track left behind');
          rmSync(wav, { force: true });
        }
      },
    },
    {
      name: 'load_sample: Simpler nuevo con replace_sample, en One-Shot (y undo)',
      critical: true,
      run: async () => {
        if (hello?.capabilities.includes('insert_device') !== true)
          return 'sin capacidad (omitido)';
        const wav = join(tmpdir(), 'frequencia-check-shot.wav');
        writeSilentWav(wav);
        try {
          const loaded = await client.call('load_sample', {
            track_index: trackIndex,
            file_path: wav,
            one_shot: true,
          });
          const device = (await client.call('get_track', { track_index: trackIndex })).devices[
            loaded.device_index
          ];
          check(device?.class_name === 'OriginalSimpler', `device ${JSON.stringify(device)}`);
          check(loaded.undo_steps === 2, `undo_steps ${String(loaded.undo_steps)}`);
          // La carga del sample es un paso aparte: el primer undo no cambia nada visible.
          await undo();
          await undoAndCheck('simpler', async () => (await devices()).length === 0);
          return `${loaded.sample} en ${device.name}, ${String(loaded.undo_steps)} pasos de undo`;
        } finally {
          // Live puede seguir teniendo el archivo abierto: si no se puede borrar, queda en temp.
          try {
            rmSync(wav, { force: true });
          } catch {
            // se limpia con la carpeta temporal del sistema
          }
        }
      },
    },
    {
      name: 'build_drum_rack: dos pads con in_note y Simpler (y undo)',
      critical: true,
      run: async () => {
        if (hello?.capabilities.includes('drum_rack_chains') !== true) {
          return 'Live sin RackDevice.insert_chain (12.3+) (omitido)';
        }
        const kick = join(tmpdir(), 'frequencia-check-kick.wav');
        const hat = join(tmpdir(), 'frequencia-check-hat.wav');
        writeSilentWav(kick);
        writeSilentWav(hat);
        const built = await client.call('build_drum_rack', {
          track_index: trackIndex,
          pads: [
            { file_path: kick, note: 36, name: 'Kick' },
            { file_path: hat, note: 42, choke_group: 1 },
          ],
        });
        check(
          JSON.stringify(built.pads.map((pad) => pad.note)) === '[36,42]',
          JSON.stringify(built),
        );
        const rack = (await client.call('get_track', { track_index: trackIndex })).devices[
          built.device_index
        ];
        check(rack?.class_name === 'DrumGroupDevice', `device ${JSON.stringify(rack)}`);
        for (let i = 1; i < built.undo_steps; i += 1) await undo();
        await undoAndCheck('drum rack', async () => (await devices()).length === 0);
        return `pads ${built.pads.map((pad) => `${String(pad.note)} ${pad.sample}`).join(', ')}; ${String(built.undo_steps)} pasos de undo`;
      },
    },
    {
      name: 'insert_device con parámetros por alias y set_device_parameters estricto (y undo)',
      critical: true,
      run: async () => {
        const inserted = await client.call('insert_device', {
          track_index: trackIndex,
          device_name: 'Wavetable',
          parameters: [
            { names: ['Filter 1 Freq', 'Flt 1 Freq'], display_value: '700 Hz' },
            { names: ['Flt 1 Type'], display_value: 'Lowpass' },
            { names: ['No Such Parameter'], value: 1 },
          ],
        });
        const freq = inserted.changed?.find((change) => change.name === 'Flt 1 Freq');
        check(
          freq !== undefined &&
            freq.display.endsWith('Hz') &&
            Math.abs(Number.parseFloat(freq.display) - 700) < 15,
          JSON.stringify(inserted),
        );
        check(
          inserted.skipped?.length === 1 && inserted.skipped[0]?.name === 'No Such Parameter',
          JSON.stringify(inserted.skipped),
        );
        // Estricto: un cambio inválido no aplica ninguno.
        await expectError(
          client.call('set_device_parameters', {
            track_index: trackIndex,
            device_index: inserted.device_index,
            changes: [
              { names: ['Flt 1 Freq'], display_value: '2 kHz' },
              { names: ['Flt 1 Type'], display_value: 'Wobble' },
            ],
          }),
          'BAD_REQUEST',
        );
        const after = (await parametersOf(inserted.device_index)).find(
          (p) => p.name === 'Flt 1 Freq',
        );
        check(after?.display === freq.display, `changed anyway: ${String(after?.display)}`);
        const batch = await client.call('set_device_parameters', {
          track_index: trackIndex,
          device_index: inserted.device_index,
          changes: [
            { names: ['Flt 1 Freq'], display_value: '2 kHz' },
            { names: ['Amp Attack'], display_value: '5 ms' },
          ],
        });
        check(batch.changed.length === 2, JSON.stringify(batch));
        // El lote es un paso de undo: un Ctrl+Z vuelve el filtro a como quedó al insertar.
        await undoAndCheck(
          'parameter batch',
          async () =>
            (await parametersOf(inserted.device_index)).find((p) => p.name === 'Flt 1 Freq')
              ?.display === freq.display,
        );
        // Insertar con parámetros: se mide cuántos pasos registra Live (como al cargar samples).
        let insertSteps = 0;
        while ((await devices()).length > 0) {
          check(insertSteps < 4, 'the Wavetable is still there after 4 undos');
          await undo();
          insertSteps += 1;
        }
        check(
          insertSteps === inserted.undo_steps,
          `insert_device says ${String(inserted.undo_steps)} undo steps, Live took ${String(insertSteps)}`,
        );
        return (
          `Wavetable: ${freq.display}, un alias salteado, lote estricto rechazado, lote = 1 paso; ` +
          `insertar con parámetros = ${String(insertSteps)} pasos de undo`
        );
      },
    },
    {
      name: 'devices en un return y en el master (y undo)',
      critical: true,
      run: async () => {
        const returnTrack = await client.call('create_return_track', {});
        const reverb = await client.call('insert_device', {
          return_index: returnTrack.return_index,
          device_name: 'Hybrid Reverb',
          parameters: [{ names: ['Dry/Wet'], display_value: '100 %' }],
        });
        check(
          reverb.track_index === null && reverb.changed?.[0]?.display === '100 %',
          JSON.stringify(reverb),
        );
        for (let i = 0; i < (reverb.undo_steps ?? 1); i += 1) await undo();
        await undo();
        const masterBefore = (await session()).return_tracks.length;
        check(masterBefore === initial?.return_tracks.length, 'return not undone');
        const utility = await client.call('insert_device', {
          master: true,
          device_name: 'Utility',
        });
        const detail = await client.call('get_device_parameters', {
          master: true,
          device_index: utility.device_index,
        });
        check(detail.class_name === utility.class_name, JSON.stringify(detail));
        await undo();
        await expectError(
          client.call('get_device_parameters', {
            master: true,
            device_index: utility.device_index,
          }),
          'NOT_FOUND',
        );
        return `Hybrid Reverb en ${returnTrack.name} y ${utility.name} en el master, deshechos`;
      },
    },
    {
      name: 'set_sidechain: Compressor desde otro track (y undo)',
      critical: false,
      run: async () => {
        const inserted = await client.call('insert_device', {
          track_index: trackIndex,
          device_name: 'Compressor',
        });
        let removed = false;
        try {
          // Live solo ofrece como fuente tracks que dan audio: un track MIDI sin instrumento no.
          const tracks = (await session()).tracks;
          const source = tracks.find(
            (track) =>
              track.index !== trackIndex && (track.type === 'audio' || track.devices.length > 0),
          );
          if (source === undefined)
            return 'no hay un track con audio para usar de fuente (omitido)';
          const routed = await client.call('set_sidechain', {
            track_index: trackIndex,
            device_index: inserted.device_index,
            source_track_index: source.index,
          });
          check(routed.enabled && routed.source === source.name, JSON.stringify(routed));
          const on = (await parametersOf(inserted.device_index)).find((p) => p.name === 'S/C On');
          check(on?.display === 'On', `S/C On: ${String(on?.display)}`);
          // Se deshace hasta que el Compressor desaparece: el total menos su inserción (1 paso)
          // son los pasos del sidechain.
          let total = 0;
          while ((await devices()).length > 0) {
            check(total < 5, 'the Compressor is still there after 5 undos');
            await undo();
            total += 1;
          }
          removed = true;
          check(
            total - 1 === routed.undo_steps,
            `set_sidechain says ${String(routed.undo_steps)} undo steps, Live took ${String(total - 1)}`,
          );
          return `sidechain desde "${routed.source}" y S/C On; ${String(total - 1)} pasos de undo`;
        } finally {
          if (!removed) {
            await undoAndCheck('compressor', async () => (await devices()).length === 0);
          }
        }
      },
    },
    {
      name: 'get_meters: niveles de tracks, returns y master',
      critical: false,
      run: async () => {
        const meters = await client.call('get_meters', {});
        check(meters.tracks.length === (await session()).tracks.length, JSON.stringify(meters));
        const loudest = Math.max(meters.master, ...meters.tracks.map((track) => track.level));
        return `${String(meters.tracks.length)} tracks, máximo ${loudest.toFixed(3)} (${meters.is_playing ? 'sonando' : 'parado'})`;
      },
    },
    {
      name: 'get_session_audit: routing, mixer, latencia y clips de audio',
      critical: false,
      run: async () => {
        const audit = await client.call('get_session_audit', {});
        const info = await session();
        check(audit.tracks.length === info.tracks.length, JSON.stringify(audit.tracks.length));
        check(audit.returns.length === info.return_tracks.length, 'returns');
        check(audit.master.kind === 'master', 'master');
        const devices = [...audit.tracks, ...audit.returns, audit.master].flatMap((t) => t.devices);
        const withLatency = devices.filter((device) => device.latency_in_samples !== null).length;
        const clips = audit.tracks.reduce(
          (n, t) => n + t.session_clips.length + t.arrangement_clips.length,
          0,
        );
        return `${String(audit.tracks.length)} tracks, ${String(devices.length)} devices (${String(withLatency)} con latencia), ${String(clips)} clips de audio`;
      },
    },
    {
      name: 'FrequencIA Probe (Max for Live): browser_search, load_browser_item con device_index, delete_device',
      critical: false,
      run: async () => {
        let uri: string | undefined;
        // El índice del browser se arma de a poco en el hilo de Live: reintentar unos segundos.
        for (let attempt = 0; attempt < 20 && uri === undefined; attempt += 1) {
          const found = await client.call('browser_search', {
            query: 'FrequencIA Probe',
            category: 'user_library',
          });
          uri = found.items.find((item) => item.name.startsWith('FrequencIA Probe'))?.uri;
          if (uri === undefined && found.complete) break;
        }
        if (uri === undefined) {
          throw new CheckSkipped(
            'FrequencIA Probe no está en el browser de Live: omitido. Corré `pnpm remote:install`, ' +
              'configurá la User Library en Live (Settings → Library) y verificá que Max for Live ' +
              '(Suite) esté disponible.',
          );
        }
        const before = (await session()).tracks.length;
        let probeLoaded = false;
        let host = -1;
        try {
          const created = await client.call('create_audio_track', { name: `${CHECK_TRACK} probe` });
          host = created.track_index;
          await client.call('insert_device', { track_index: host, device_name: 'Utility' });
          const loaded = await client.call('load_browser_item', {
            track_index: host,
            uri,
            device_index: 0,
          });
          probeLoaded = true;
          // Max carga y compila el patch de forma asíncrona: tocarlo o borrarlo antes puede tirar Live.
          await sleep(PROBE_SETTLE_MS);
          check(
            loaded.device_index === 0 && loaded.devices[0]?.name === 'FrequencIA Probe',
            `la sonda quedó en ${String(loaded.device_index)}: ${loaded.devices.map((d) => d.name).join(', ')}`,
          );
          const detail = await client.call('get_device_parameters', {
            track_index: host,
            device_index: 0,
          });
          const names = detail.parameters.map((parameter) => parameter.name);
          check(
            names.includes('probe_id') && names.includes('port'),
            `parámetros de la sonda: ${detail.parameters
              .map(
                (parameter) =>
                  `${parameter.name} [${String(parameter.min)}..${String(parameter.max)}]`,
              )
              .join(', ')}`,
          );
          const set = await client.call('set_device_parameters', {
            track_index: host,
            device_index: 0,
            changes: [
              { names: ['probe_id'], value: 4242 },
              { names: ['port'], value: 40123 },
            ],
          });
          check(set.changed.length === 2, JSON.stringify(set));
          const deleted = await client.call('delete_device', {
            track_index: host,
            device_index: 0,
          });
          probeLoaded = false;
          check(
            deleted.name === 'FrequencIA Probe' && deleted.device_count === 1,
            JSON.stringify(deleted),
          );
          return `sonda cargada en ${String(loaded.device_index)}, parámetros probe_id y port, borrada (clase ${detail.class_name})`;
        } finally {
          // Nunca deshacer la carga de la sonda: en Live 12.4.16 el undo (ADeleteAction) de un
          // device de Max a medio cargar tiró Live. Se borra explícitamente y después se espera.
          if (probeLoaded) {
            await sleep(PROBE_SETTLE_MS);
            await client
              .call('delete_device', { track_index: host, device_index: 0 })
              .catch(() => undefined);
            await sleep(PROBE_SETTLE_MS);
          }
          for (let i = 0; i < 10 && (await session()).tracks.length > before; i += 1) await undo();
        }
      },
    },
    {
      name: 'create_return_track (y undo)',
      critical: true,
      run: async () => {
        const count = (await session()).return_tracks.length;
        const created = await client.call('create_return_track', { name: CHECK_TRACK });
        check(created.return_index === count, `return_index ${String(created.return_index)}`);
        const sends = (await client.call('get_track', { track_index: trackIndex })).mixer.sends;
        check(sends.length === count + 1, `${String(sends.length)} sends`);
        await undoAndCheck('returns', async () => (await session()).return_tracks.length === count);
        return `return ${String(created.return_index)} y un send nuevo en cada track`;
      },
    },
    {
      name: 'delete_track (y undo lo trae de vuelta)',
      critical: true,
      run: async () => {
        const created = await client.call('create_midi_track', { name: `${CHECK_TRACK} 2` });
        const deleted = await client.call('delete_track', { track_index: created.track_index });
        check(deleted.deleted === `${CHECK_TRACK} 2`, `deleted ${deleted.deleted}`);
        await undoAndCheck(
          'deleted track',
          async () => trackNames(await session())[created.track_index] === `${CHECK_TRACK} 2`,
        );
        await undo();
        return 'borrado y recuperado';
      },
    },
  ];
  const steps: Step[] = [
    {
      name: 'conexión, versión y capacidades',
      critical: true,
      run: async () => {
        hello = await client.connect();
        for (const capability of ['extended_notes', 'undo_steps']) {
          check(hello.capabilities.includes(capability), `missing capability ${capability}`);
        }
        const { major, minor, bugfix } = hello.live_version;
        return `Live ${String(major)}.${String(minor)}.${String(bugfix)}, script ${hello.script_version}, ${hello.capabilities.join(' ')}`;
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
    ...deviceSteps,
    ...mixSteps,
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
        if (error instanceof CheckSkipped) {
          report({ name: step.name, status: 'skipped', detail: error.message });
          continue;
        }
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
