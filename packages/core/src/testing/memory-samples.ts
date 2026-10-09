import { analyzeSample } from '../domain/samples/names.js';
import type { Sample, SampleQuery, SampleRepository } from '../domain/samples/samples.js';

/** Librería de samples en memoria con la misma semántica de búsqueda que la de SQLite. */
export class InMemorySampleRepository implements SampleRepository {
  readonly #samples: Sample[];

  constructor(samples: Sample[] = []) {
    this.#samples = samples;
  }

  /** Agrega un sample como lo haría el indexador ("/lib" + ruta relativa). */
  add(relativePath: string, durationSec: number | null, root = '/lib'): Sample {
    const sample: Sample = {
      id: this.#samples.length + 1,
      path: `${root}/${relativePath}`,
      root,
      durationSec,
      ...analyzeSample(relativePath, durationSec),
    };
    this.#samples.push(sample);
    return sample;
  }

  all(): Sample[] {
    return [...this.#samples];
  }

  search(query: SampleQuery): Promise<Sample[]> {
    const words = (query.text ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const results = this.#samples.filter((sample) => {
      const haystack = `${sample.name} ${sample.tags.join(' ')}`.toLowerCase();
      return (
        words.every((word) => haystack.includes(word)) &&
        (query.kind === undefined || sample.kind === query.kind) &&
        (query.category === undefined || sample.category === query.category) &&
        (query.drum === undefined || sample.drum === query.drum) &&
        (query.key === undefined || sample.key?.toLowerCase() === query.key.toLowerCase()) &&
        (query.bpmMin === undefined || (sample.bpm !== null && sample.bpm >= query.bpmMin)) &&
        (query.bpmMax === undefined || (sample.bpm !== null && sample.bpm <= query.bpmMax))
      );
    });
    return Promise.resolve(results.slice(0, query.limit ?? 50));
  }

  get(id: number): Promise<Sample | null> {
    return Promise.resolve(this.#samples.find((sample) => sample.id === id) ?? null);
  }

  count(): Promise<number> {
    return Promise.resolve(this.#samples.length);
  }
}
