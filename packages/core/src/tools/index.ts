import { arrangeScenes, deleteArrangementClip, getArrangement } from './definitions/arrangement.js';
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
import { writeDrumPattern } from './definitions/music.js';
import { buildDrumRack, loadSample, searchSamples } from './definitions/samples.js';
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
  // Librería de samples
  searchSamples,
  loadSample,
  buildDrumRack,
  undo,
];

export function createProducerRegistry(): ToolRegistry {
  return new ToolRegistry(PRODUCER_TOOLS);
}

export { arrangeScenes, deleteArrangementClip, getArrangement } from './definitions/arrangement.js';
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
export { writeDrumPattern } from './definitions/music.js';
export { buildDrumRack, loadSample, searchSamples } from './definitions/samples.js';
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
