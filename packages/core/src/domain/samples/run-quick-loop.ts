import { beatsPerBar } from '../model.js';
import type { AbletonGateway } from '../ports.js';
import type { QuickLoopPlan } from './quick-loop.js';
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
}

/**
 * Lleva un plan de Quick Loop a Live: un track por parte, con su clip en la primera escena.
 * Loops → track de audio con el archivo; one-shots → track MIDI con Simpler y el patrón.
 */
export async function runQuickLoop(
  gateway: AbletonGateway,
  plan: QuickLoopPlan,
): Promise<QuickLoopResult> {
  const result: QuickLoopResult = { tracks: [], undoSteps: 0 };
  const step = async <T>(operation: Promise<T>): Promise<T> => {
    const value = await operation;
    result.undoSteps += 1;
    return value;
  };
  const { tempo, timeSignature } = await gateway.getSessionInfo();
  if (Math.abs(tempo - plan.tempo) > 1e-6) await step(gateway.setTempo(plan.tempo));
  const length = plan.bars * beatsPerBar(timeSignature);
  for (const part of plan.parts) {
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
