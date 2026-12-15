import type { ProbeSample } from '@frequencia/core';

export const PROBE_ADDRESS = '/frequencia/probe';

export type OscArg = number | string | boolean | null;

export interface OscMessage {
  address: string;
  args: OscArg[];
}

export class OscDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OscDecodeError';
  }
}

/** String OSC: terminada en NUL y completada con NUL hasta un múltiplo de 4 bytes. */
function readString(buffer: Buffer, offset: number): { value: string; next: number } {
  const end = buffer.indexOf(0, offset);
  if (end === -1) throw new OscDecodeError('unterminated string');
  const next = offset + Math.ceil((end - offset + 1) / 4) * 4;
  if (next > buffer.length) throw new OscDecodeError('string padding overruns the packet');
  return { value: buffer.toString('utf8', offset, end), next };
}

function need(buffer: Buffer, offset: number, size: number): void {
  if (offset + size > buffer.length) throw new OscDecodeError('arguments overrun the packet');
}

/**
 * Decodifica un mensaje OSC 1.0 (no bundles). Tipos: i, f, s, d, h (int64 como número), T, F,
 * N. Es lo que manda `udpsend` de Max con un mensaje que empieza con "/".
 */
export function decodeOsc(buffer: Buffer): OscMessage {
  if (buffer.length === 0) throw new OscDecodeError('empty packet');
  const address = readString(buffer, 0);
  if (address.value === '#bundle') throw new OscDecodeError('bundles are not supported');
  if (!address.value.startsWith('/')) throw new OscDecodeError('address must start with "/"');
  // Sin type tags (OSC viejo): el mensaje no tiene argumentos que podamos leer.
  if (address.next >= buffer.length) return { address: address.value, args: [] };
  const tags = readString(buffer, address.next);
  if (!tags.value.startsWith(',')) throw new OscDecodeError('missing type tag string');
  let offset = tags.next;
  const args: OscArg[] = [];
  for (const tag of tags.value.slice(1)) {
    switch (tag) {
      case 'i':
        need(buffer, offset, 4);
        args.push(buffer.readInt32BE(offset));
        offset += 4;
        break;
      case 'f':
        need(buffer, offset, 4);
        args.push(buffer.readFloatBE(offset));
        offset += 4;
        break;
      case 'd':
        need(buffer, offset, 8);
        args.push(buffer.readDoubleBE(offset));
        offset += 8;
        break;
      case 'h':
        need(buffer, offset, 8);
        args.push(Number(buffer.readBigInt64BE(offset)));
        offset += 8;
        break;
      case 's': {
        const text = readString(buffer, offset);
        args.push(text.value);
        offset = text.next;
        break;
      }
      case 'T':
        args.push(true);
        break;
      case 'F':
        args.push(false);
        break;
      case 'N':
        args.push(null);
        break;
      default:
        throw new OscDecodeError(`unsupported type tag '${tag}'`);
    }
  }
  return { address: address.value, args };
}

/**
 * `/frequencia/probe <id> <peak_db> <rms_db> <true_peak_db> <clipped> <correlation>`.
 * null si el paquete es otra cosa o está mal formado: el listener lo ignora.
 */
export function decodeProbeMessage(buffer: Buffer): ProbeSample | null {
  let message: OscMessage;
  try {
    message = decodeOsc(buffer);
  } catch (error) {
    if (error instanceof OscDecodeError) return null;
    throw error;
  }
  if (message.address !== PROBE_ADDRESS || message.args.length !== 6) return null;
  const [probeId, peakDb, rmsDb, truePeakDb, clipped, correlation] = message.args;
  if (
    typeof probeId !== 'number' ||
    typeof peakDb !== 'number' ||
    typeof rmsDb !== 'number' ||
    typeof truePeakDb !== 'number' ||
    typeof clipped !== 'number' ||
    typeof correlation !== 'number'
  ) {
    return null;
  }
  return {
    probeId: Math.round(probeId),
    peakDb,
    rmsDb,
    truePeakDb,
    clipped: Math.max(0, Math.round(clipped)),
    correlation,
  };
}
