import type { ProbeSample, ProbeSession } from '../domain/probe.js';

/** Sonda falsa: `read` arma lo que "llega" por UDP durante `collect` (mirando el set falso). */
export class FakeProbeSession implements ProbeSession {
  readonly port: number;
  /** Cuántos segundos se pidieron en cada `collect`. */
  readonly collected: number[] = [];
  listening = 0;
  readonly #read: () => ProbeSample[] | Promise<ProbeSample[]>;
  readonly #failure: Error | undefined;

  constructor(
    read: () => ProbeSample[] | Promise<ProbeSample[]> = () => [],
    options: { port?: number; failWith?: Error } = {},
  ) {
    this.#read = read;
    this.port = options.port ?? 40123;
    this.#failure = options.failWith;
  }

  ensureListening(): Promise<number> {
    this.listening += 1;
    return this.#failure === undefined ? Promise.resolve(this.port) : Promise.reject(this.#failure);
  }

  async collect(seconds: number): Promise<ProbeSample[]> {
    this.collected.push(seconds);
    return this.#read();
  }
}
