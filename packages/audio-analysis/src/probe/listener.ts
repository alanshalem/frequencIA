import { createSocket, type Socket } from 'node:dgram';

import type { ProbeSample, ProbeSession } from '@frequencia/core';

import { decodeProbeMessage } from './osc.js';

export interface ProbeListenerOptions {
  /** Puerto UDP; 0 (default) deja que el sistema elija uno libre: las sondas lo reciben por parámetro. */
  port?: number;
  /** Solo loopback: la sonda manda a 127.0.0.1. */
  host?: string;
  /** Espera (inyectable en tests). */
  wait?: (ms: number) => Promise<void>;
}

/** Escucha los mensajes `/frequencia/probe` de las sondas de Max for Live (UDP, OSC). */
export class ProbeListener implements ProbeSession {
  readonly #options: ProbeListenerOptions;
  #socket: Promise<{ socket: Socket; port: number }> | undefined;
  #samples: ProbeSample[] = [];

  constructor(options: ProbeListenerOptions = {}) {
    this.#options = options;
  }

  ensureListening(): Promise<number> {
    this.#socket ??= this.#open();
    return this.#socket.then(({ port }) => port);
  }

  async collect(seconds: number): Promise<ProbeSample[]> {
    await this.ensureListening();
    this.#samples = [];
    const wait =
      this.#options.wait ??
      ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    await wait(seconds * 1000);
    const collected = this.#samples;
    this.#samples = [];
    return collected;
  }

  async close(): Promise<void> {
    const opened = this.#socket;
    this.#socket = undefined;
    if (opened === undefined) return;
    const { socket } = await opened.catch(() => ({ socket: undefined }));
    if (socket === undefined) return;
    await new Promise<void>((resolve) => {
      socket.close(resolve);
    });
  }

  #open(): Promise<{ socket: Socket; port: number }> {
    const socket = createSocket('udp4');
    socket.on('message', (message) => {
      const sample = decodeProbeMessage(message);
      if (sample !== null) this.#samples.push(sample);
    });
    return new Promise((resolve, reject) => {
      socket.once('error', (error) => {
        this.#socket = undefined;
        socket.close();
        reject(error);
      });
      socket.bind(this.#options.port ?? 0, this.#options.host ?? '127.0.0.1', () => {
        // Un error posterior (red caída) no debe tumbar el proceso.
        socket.on('error', () => undefined);
        // Escuchar no mantiene vivo el proceso: lo mantiene collect() mientras espera.
        socket.unref();
        resolve({ socket, port: socket.address().port });
      });
    });
  }
}
