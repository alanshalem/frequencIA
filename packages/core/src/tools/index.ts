import { arrangeScenes, deleteArrangementClip, getArrangement } from './definitions/arrangement.js';
import { analyzeMix } from './definitions/audio.js';
import { writeClipAutomation } from './definitions/automation.js';
import {
  addNotes,
  createAudioClip,
  createMidiClip,
  duplicateClipToArrangement,
  getClip,
  setClipLoop,
} from './definitions/clips.js';
import {
  getDeviceParameters,
  loadAudioEffect,
  loadBrowserItem,
  loadInstrument,
  searchBrowser,
  setDeviceOn,
  setDeviceParameter,
} from './definitions/devices.js';
import { transformClip, writeEuclideanRhythm } from './definitions/editing.js';
import { writeBassline, writeChordProgression } from './definitions/harmony.js';
import { setMixer } from './definitions/mixer.js';
import { probeChain, removeProbes } from './definitions/probe.js';
import { mixReport } from './definitions/report.js';
import { composeSongTool } from './definitions/song.js';
import { writeDrumPattern } from './definitions/music.js';
import { buildDrumRack, loadSample, searchSamples } from './definitions/samples.js';
import { addEffects, addTransition, balanceMix, designSound } from './definitions/sound.js';
import {
  createScene,
  getSessionInfo,
  setTempo,
  setTimeSignature,
  transport,
  undo,
} from './definitions/session.js';
import {
  createTrack,
  deleteTrack,
  getTrack,
  renameTrack,
  setTrackColor,
} from './definitions/tracks.js';
import { ToolRegistry } from './registry.js';
import type { Tool } from './tool.js';

export const PRODUCER_TOOLS: readonly Tool[] = [
  // Set, transporte y escenas
  getSessionInfo,
  setTempo,
  setTimeSignature,
  createScene,
  transport,
  // Tracks y mixer
  createTrack,
  renameTrack,
  setTrackColor,
  getTrack,
  deleteTrack,
  setMixer,
  // Clips
  createMidiClip,
  addNotes,
  getClip,
  setClipLoop,
  duplicateClipToArrangement,
  createAudioClip,
  // Arrangement
  getArrangement,
  arrangeScenes,
  composeSongTool,
  deleteArrangementClip,
  // Música de alto nivel
  writeDrumPattern,
  writeChordProgression,
  writeBassline,
  writeEuclideanRhythm,
  transformClip,
  // Devices y automatización
  loadInstrument,
  loadAudioEffect,
  searchBrowser,
  loadBrowserItem,
  getDeviceParameters,
  setDeviceParameter,
  setDeviceOn,
  writeClipAutomation,
  // Sound design y mezcla
  designSound,
  addEffects,
  balanceMix,
  addTransition,
  // Escuchar la mezcla exportada
  analyzeMix,
  mixReport,
  probeChain,
  removeProbes,
  // Librería de samples
  searchSamples,
  loadSample,
  buildDrumRack,
  undo,
];

/**
 * Tools que no van en el set compacto (proveedores con ~8000 tokens por pedido, como Groq
 * gratis): lo menos usado en una sesión rápida.
 */
export const COMPACT_EXCLUDED: ReadonlySet<string> = new Set([
  'balance_mix',
  'analyze_mix',
  'mix_report',
  'probe_chain',
  'remove_probes',
  'add_transition',
  'delete_arrangement_clip',
  'set_time_signature',
  'set_device_on',
  'set_track_color',
  'set_clip_loop',
]);
/** Sin analizador de audio esta tool solo puede contestar que no está disponible. */
export const AUDIO_TOOLS: ReadonlySet<string> = new Set(['analyze_mix']);
/** Sin librería de samples estas tools solo pueden contestar que no hay librería. */
export const SAMPLE_TOOLS: ReadonlySet<string> = new Set([
  'search_samples',
  'load_sample',
  'build_drum_rack',
]);

export interface RegistryOptions {
  compact?: boolean;
  /** false = el usuario no configuró una librería de samples. Default true. */
  samples?: boolean;
  /** false = no hay analizador de audio configurado. Default true. */
  audio?: boolean;
}

export function createProducerRegistry(options: RegistryOptions = {}): ToolRegistry {
  return new ToolRegistry(
    PRODUCER_TOOLS.filter(
      (tool) =>
        !(options.compact === true && COMPACT_EXCLUDED.has(tool.name)) &&
        !(options.samples === false && SAMPLE_TOOLS.has(tool.name)) &&
        !(options.audio === false && AUDIO_TOOLS.has(tool.name)),
    ),
  );
}

export { arrangeScenes, deleteArrangementClip, getArrangement } from './definitions/arrangement.js';
export { analyzeMix, mixWarnings } from './definitions/audio.js';
export { writeClipAutomation } from './definitions/automation.js';
export {
  addNotes,
  createAudioClip,
  createMidiClip,
  duplicateClipToArrangement,
  getClip,
  setClipLoop,
} from './definitions/clips.js';
export {
  getDeviceParameters,
  loadAudioEffect,
  loadBrowserItem,
  loadInstrument,
  NATIVE_AUDIO_EFFECTS,
  NATIVE_INSTRUMENTS,
  searchBrowser,
  setDeviceOn,
  setDeviceParameter,
} from './definitions/devices.js';
export { transformClip, writeEuclideanRhythm } from './definitions/editing.js';
export { writeBassline, writeChordProgression } from './definitions/harmony.js';
export { setMixer } from './definitions/mixer.js';
export { composeSongTool } from './definitions/song.js';
export { writeDrumPattern } from './definitions/music.js';
export { buildDrumRack, loadSample, searchSamples } from './definitions/samples.js';
export { probeChain, removeProbes } from './definitions/probe.js';
export { mixReport } from './definitions/report.js';
export { addEffects, addTransition, balanceMix, designSound } from './definitions/sound.js';
export {
  createScene,
  getSessionInfo,
  setTempo,
  setTimeSignature,
  transport,
  undo,
} from './definitions/session.js';
export {
  createTrack,
  deleteTrack,
  getTrack,
  renameTrack,
  setTrackColor,
  TRACK_COLORS,
} from './definitions/tracks.js';
export { ToolRegistry } from './registry.js';
export { sessionView } from './session-view.js';
export * from './tool.js';
export { toolInputJsonSchema } from './json-schema.js';
