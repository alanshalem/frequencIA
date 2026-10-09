// Chromium (el preview de la app) no reproduce AIFF, un formato muy común en librerías de
// samples (en la Core Library de Ableton son más de 1300 archivos). Para el preview se
// convierte en memoria a WAV: el audio es el mismo PCM, con los bytes de cada muestra al revés.

interface AiffFormat {
  channels: number;
  frames: number;
  bits: number;
  sampleRate: number;
  /** El AIFF común es big-endian; 'sowt' (AIFF-C) ya viene little-endian. */
  littleEndian: boolean;
  float: boolean;
}

/** Float de 80 bits (IEEE 754 extendido) en el que AIFF guarda la frecuencia de muestreo. */
function readExtended(buffer: Buffer, offset: number): number {
  const exponent = buffer.readUInt16BE(offset) & 0x7fff;
  const mantissa = buffer.readUInt32BE(offset + 2) * 2 ** 32 + buffer.readUInt32BE(offset + 6);
  return mantissa * 2 ** (exponent - 16383 - 63);
}

function readFormat(
  buffer: Buffer,
  offset: number,
  size: number,
  aifc: boolean,
): AiffFormat | null {
  if (size < 18) return null;
  const compression =
    aifc && size >= 22 ? buffer.toString('latin1', offset + 18, offset + 22) : 'NONE';
  const format = {
    channels: buffer.readUInt16BE(offset),
    frames: buffer.readUInt32BE(offset + 2),
    bits: buffer.readUInt16BE(offset + 6),
    sampleRate: readExtended(buffer, offset + 8),
  };
  switch (compression) {
    case 'NONE':
    case 'twos':
      return { ...format, littleEndian: false, float: false };
    case 'sowt':
      return { ...format, littleEndian: true, float: false };
    case 'fl32':
    case 'FL32':
      return { ...format, bits: 32, littleEndian: false, float: true };
    default:
      return null;
  }
}

function wavHeader(format: AiffFormat, dataSize: number): Buffer {
  const bytes = format.bits / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataSize, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(format.float ? 3 : 1, 20);
  header.writeUInt16LE(format.channels, 22);
  header.writeUInt32LE(Math.round(format.sampleRate), 24);
  header.writeUInt32LE(Math.round(format.sampleRate) * format.channels * bytes, 28);
  header.writeUInt16LE(format.channels * bytes, 32);
  header.writeUInt16LE(format.bits, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataSize, 40);
  return header;
}

/** AIFF / AIFF-C sin comprimir → WAV. null si no es un AIFF que se sepa convertir. */
export function aiffToWav(file: Buffer): Buffer | null {
  if (file.length < 12 || file.toString('latin1', 0, 4) !== 'FORM') return null;
  const kind = file.toString('latin1', 8, 12);
  if (kind !== 'AIFF' && kind !== 'AIFC') return null;
  let format: AiffFormat | null = null;
  let sound: Buffer | null = null;
  for (let offset = 12; offset + 8 <= file.length;) {
    const id = file.toString('latin1', offset, offset + 4);
    const size = file.readUInt32BE(offset + 4);
    const body = offset + 8;
    if (id === 'COMM') format = readFormat(file, body, size, kind === 'AIFC');
    if (id === 'SSND' && body + 8 <= file.length) {
      const start = body + 8 + file.readUInt32BE(body);
      sound = file.subarray(start, Math.min(file.length, body + size));
    }
    offset = body + size + (size % 2);
  }
  if (format === null || sound === null || format.bits % 8 !== 0 || format.bits > 32) return null;
  const bytes = format.bits / 8;
  const length = Math.min(sound.length, format.frames * format.channels * bytes);
  const data = Buffer.from(sound.subarray(0, length - (length % bytes)));
  if (bytes === 1) {
    // WAV de 8 bits es sin signo; AIFF, con signo.
    for (let i = 0; i < data.length; i += 1) data[i] = ((data[i] ?? 0) + 128) & 0xff;
  } else if (!format.littleEndian) {
    for (let i = 0; i < data.length; i += bytes) data.subarray(i, i + bytes).reverse();
  }
  return Buffer.concat([wavHeader(format, data.length), data]);
}
