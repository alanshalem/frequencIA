import {
  beatsPerBar,
  DRUM_RACK_TRACK,
  newSeed,
  planQuickLoop,
  runQuickLoop,
  type AbletonGateway,
  type Sample,
  type SampleCategory,
} from '@frequencia/core';

import type { QuickLoopView } from '../../shared/ipc';
import type { Language } from '../../shared/locale';
import { createMainTranslate } from '../i18n';

export interface QuickLoopRequest {
  tempo: number;
  bars: number;
  categories: SampleCategory[];
  drums: 'auto' | 'loop' | 'kit';
  seed?: number | undefined;
  /** Shuffle: borra los tracks del último Quick Loop antes de generar otro. */
  replaceLast: boolean;
}

export interface QuickLoopServiceOptions {
  gateway: () => Promise<AbletonGateway>;
  samples: () => Sample[];
  /** Capacidades que anunció el Remote Script (drum_rack_chains = Live 12.3+). */
  capabilities: () => readonly string[];
  onSetChanged: () => void;
  /** Idioma de los errores (por defecto español). */
  language?: () => Language;
}

/**
 * Quick Loop + Shuffle sin IA: el plan sale de `core` (puro, por seed) y se ejecuta en Live.
 * Recuerda los tracks del último resultado para reemplazarlos, escucharlos o pararlos.
 */
export class QuickLoopService {
  readonly #options: QuickLoopServiceOptions;
  #lastTracks: string[] = [];

  constructor(options: QuickLoopServiceOptions) {
    this.#options = options;
  }

  async generate(request: QuickLoopRequest): Promise<QuickLoopView> {
    const t = createMainTranslate(this.#options.language?.() ?? 'es');
    const gateway = await this.#options.gateway();
    const library = this.#options.samples();
    if (library.length === 0) {
      throw new Error(t('quickloop.emptyLibrary'));
    }
    const { timeSignature } = await gateway.getSessionInfo();
    const seed = request.seed ?? newSeed();
    const plan = planQuickLoop(
      library,
      {
        tempo: request.tempo,
        bars: request.bars,
        categories: request.categories,
        seed,
        drums: request.drums,
      },
      beatsPerBar(timeSignature),
    );
    if (plan.parts.length === 0) {
      throw new Error(
        t('quickloop.noSamples', {
          categories: request.categories.join(', '),
          tempo: request.tempo,
        }),
      );
    }
    if (request.replaceLast) await this.#removeLast(gateway);
    let drumRack = false;
    try {
      const result = await runQuickLoop(gateway, plan, {
        drumRack: this.#options.capabilities().includes('drum_rack_chains'),
      });
      drumRack = result.drumRack;
      this.#lastTracks = result.tracks.map((track) => track.name);
    } finally {
      this.#options.onSetChanged();
    }
    return {
      seed,
      tempo: plan.tempo,
      bars: plan.bars,
      parts: plan.parts.map((part) => ({
        trackName: drumRack && part.type === 'one-shot' ? DRUM_RACK_TRACK : part.trackName,
        type: drumRack && part.type === 'one-shot' ? 'drum-pad' : part.type,
        category: part.category,
        sample: part.sample.name,
        sampleId: part.sample.id,
      })),
      missing: plan.missing,
    };
  }

  async play(): Promise<void> {
    const gateway = await this.#options.gateway();
    for (const index of await this.#lastIndexes(gateway)) await gateway.fireClip(index, 0);
  }

  async stop(): Promise<void> {
    const gateway = await this.#options.gateway();
    for (const index of await this.#lastIndexes(gateway)) await gateway.stopClip(index);
  }

  /**
   * Índices actuales de los tracks del último Quick Loop. Se buscan por nombre desde el final
   * (los tracks nuevos van al final), así no se toca un track del usuario con otro nombre.
   */
  async #lastIndexes(gateway: AbletonGateway): Promise<number[]> {
    const { tracks } = await gateway.getSessionInfo();
    const pending = [...this.#lastTracks];
    const found: number[] = [];
    for (let index = tracks.length - 1; index >= 0 && pending.length > 0; index -= 1) {
      const at = pending.lastIndexOf(tracks[index]?.name ?? '');
      if (at === -1) continue;
      pending.splice(at, 1);
      found.push(index);
    }
    return found.sort((a, b) => a - b);
  }

  async #removeLast(gateway: AbletonGateway): Promise<void> {
    const indexes = await this.#lastIndexes(gateway);
    // De atrás hacia adelante: borrar no corre los índices que faltan.
    for (const index of indexes.reverse()) await gateway.deleteTrack(index);
    this.#lastTracks = [];
  }
}
