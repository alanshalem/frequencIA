#!/usr/bin/env node
/**
 * Builds `m4l/probe/FrequencIA Probe.amxd` from `m4l/probe/patcher.json`, deterministically
 * (same patcher in, same bytes out). The .amxd is never edited by hand.
 *
 * Container (little-endian), see docs/mix-report.md for the sources:
 *   'ampf' u32=4 'aaaa'            header; device type: aaaa audio effect, iiii instrument, mmmm MIDI
 *   'meta' u32=4 00 00 00 00       metadata
 *   'ptch' u32=<n>  <patcher JSON, UTF-8, "\n" and a NUL terminator>
 *
 * Usage: node scripts/build-probe.mjs [--check]   (--check fails if the checked-in .amxd is stale)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEVICE_TYPES = { audio_effect: 'aaaa', instrument: 'iiii', midi_effect: 'mmmm' };

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const PATCHER_PATH = join(ROOT, 'm4l', 'probe', 'patcher.json');
export const AMXD_PATH = join(ROOT, 'm4l', 'probe', 'FrequencIA Probe.amxd');

function chunk(tag, payload) {
  const header = Buffer.alloc(8);
  header.write(tag, 0, 'ascii');
  header.writeUInt32LE(payload.length, 4);
  return Buffer.concat([header, payload]);
}

/**
 * @param {string} patcherJson text of patcher.json
 * @param {keyof typeof DEVICE_TYPES} [type]
 * @returns {Buffer}
 */
export function buildAmxd(patcherJson, type = 'audio_effect') {
  // Re-serialized with tabs (what Max writes): the bytes do not depend on the checked-in formatting.
  const text = `${JSON.stringify(JSON.parse(patcherJson), null, '\t')}\n\0`;
  return Buffer.concat([
    chunk('ampf', Buffer.from(DEVICE_TYPES[type], 'ascii')),
    chunk('meta', Buffer.alloc(4)),
    chunk('ptch', Buffer.from(text, 'utf8')),
  ]);
}

/**
 * Reads the container back. Throws on anything that is not a well-formed unencrypted .amxd.
 * @param {Buffer} bytes
 */
export function parseAmxd(bytes) {
  const chunks = [];
  let offset = 0;
  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) throw new Error(`truncated chunk header at byte ${offset}`);
    const tag = bytes.toString('ascii', offset, offset + 4);
    const length = bytes.readUInt32LE(offset + 4);
    if (offset + 8 + length > bytes.length) throw new Error(`chunk '${tag}' overruns the file`);
    chunks.push({ tag, data: bytes.subarray(offset + 8, offset + 8 + length) });
    offset += 8 + length;
  }
  const tags = chunks.map(({ tag }) => tag);
  if (tags.join() !== 'ampf,meta,ptch') throw new Error(`unexpected chunks: ${tags.join()}`);
  const [header, , patch] = chunks;
  const deviceType = header.data.toString('ascii');
  if (!Object.values(DEVICE_TYPES).includes(deviceType)) {
    throw new Error(`unknown device type '${deviceType}'`);
  }
  let json = patch.data;
  if (json.at(-1) === 0) json = json.subarray(0, -1);
  return { deviceType, patcher: JSON.parse(json.toString('utf8')) };
}

function main() {
  const built = buildAmxd(readFileSync(PATCHER_PATH, 'utf8'));
  if (process.argv.includes('--check')) {
    let current = null;
    try {
      current = readFileSync(AMXD_PATH);
    } catch {
      // missing counts as stale
    }
    if (current === null || !current.equals(built)) {
      console.error('FrequencIA Probe.amxd is stale: run `node scripts/build-probe.mjs`');
      process.exitCode = 1;
    }
    return;
  }
  writeFileSync(AMXD_PATH, built);
  console.log(`wrote ${AMXD_PATH} (${String(built.length)} bytes)`);
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) main();
