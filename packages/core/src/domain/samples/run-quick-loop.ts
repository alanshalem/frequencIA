import { beatsPerBar } from '../model.js';
import type { AbletonGateway } from '../ports.js';
import { assignDrumPads } from './drum-kit.js';
import type { QuickLoopPart, QuickLoopPlan } from './quick-loop.js';
import type { SampleCategory } from './samples.js';

const COLORS: Record<SampleCategory, string> = {
  drums: '#FF3636',
  bass: '#FF8F1F',
  melodic: '#FFF034',
  fx: '#8B66F0',
};

export interface QuickLoopResult {
  /** Tracks creados, en orden (para un "Shuffle" que los reemplaza). */
  tracks: { index: number; name: string }[];
  /** Pasos de undo que agregó en Live. */
  undoSteps: number;
  /** true si los one-shots fueron a un Drum Rack (un track) y no a un Simpler por track. */
  drumRack: boolean;
}

export interface QuickLoopRunOptions {
  /** Live 12.3+: el kit de one-shots va en un solo track con Drum Rack. */
  drumRack?: boolean;
}

export const DRUM_RACK_TRACK = 'QL Drums';

type OneShotPart = Extract<QuickLoopPart, { type: 'one-shot' }>;

/**
 * Lleva un plan de Quick Loop a Live: un track por parte, con su clip en la primera escena.
 * Loops → track de audio con el archivo; one-shots → track MIDI con Simpler y el patrón.
 */
export async function runQuickLoop(
  gateway: AbletonGateway,
  plan: QuickLoopPlan,
  options: QuickLoopRunOptions = {},
): Promise<QuickLoopResult> {
  const kit = plan.parts.filter((part): part is OneShotPart => part.type === 'one-shot');
  const useRack = options.drumRack === true && kit.length > 0;
  const result: QuickLoopResult = { tracks: [], undoSteps: 0, drumRack: useRack };
  const step = async <T>(operation: Promise<T>): Promise<T> => {
    const value = await operation;
    result.undoSteps += 1;
    return value;
  };
  const { tempo, timeSignature } = await gateway.getSessionInfo();
  if (Math.abs(tempo - plan.tempo) > 1e-6) await step(gateway.setTempo(plan.tempo));
  const length = plan.bars * beatsPerBar(timeSignature);
  if (useRack) {
    // Un track con Drum Rack: cada one-shot en su pad (mapa General MIDI) y un solo clip.
    const created = await step(gateway.createMidiTrack({ name: DRUM_RACK_TRACK }));
    result.tracks.push({ index: created.trackIndex, name: created.name });
    await step(gateway.setTrackColor(created.trackIndex, COLORS.drums));
    const pads = assignDrumPads(kit.map((part) => part.sample));
    const built = await gateway.buildDrumRack(
      created.trackIndex,
      pads.map((pad) => ({
        filePath: pad.sample.path,
        note: pad.note,
        name: pad.name,
        ...(pad.chokeGroup === undefined ? {} : { chokeGroup: pad.chokeGroup }),
      })),
    );
    result.undoSteps += built.undoSteps;
    const notes = kit
      .flatMap((part, i) =>
        part.notes.map((note) => ({ ...note, pitch: pads[i]?.note ?? note.pitch })),
      )
      .sort((a, b) => a.startTime - b.startTime || a.pitch - b.pitch);
    await step(
      gateway.createMidiClip({
        trackIndex: created.trackIndex,
        sceneIndex: 0,
        length,
        name: 'Drum Kit',
        notes,
      }),
    );
  }
  for (const part of plan.parts) {
    if (useRack && part.type === 'one-shot') continue;
    const created = await step(
      part.type === 'loop'
        ? gateway.createAudioTrack({ name: part.trackName })
        : gateway.createMidiTrack({ name: part.trackName }),
    );
    result.tracks.push({ index: created.trackIndex, name: created.name });
    await step(gateway.setTrackColor(created.trackIndex, COLORS[part.category]));
    if (part.type === 'loop') {
      await step(gateway.createAudioClip(created.trackIndex, part.sample.path, { sceneIndex: 0 }));
      continue;
    }
    const loaded = await gateway.loadSample(created.trackIndex, part.sample.path, {
      oneShot: true,
    });
    result.undoSteps += loaded.undoSteps;
    await step(
      gateway.createMidiClip({
        trackIndex: created.trackIndex,
        sceneIndex: 0,
        length,
        name: part.sample.name,
        notes: part.notes,
      }),
    );
  }
  return result;
}
