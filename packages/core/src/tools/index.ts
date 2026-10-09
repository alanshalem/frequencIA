import { clearClipAutomation, writeClipAutomation } from './definitions/automation.js';
import {
  addNotes,
  createAudioClip,
  createMidiClip,
  duplicateClipToArrangement,
  fireClip,
  getClip,
  getClipNotes,
  replaceClipNotes,
  setClipLoop,
  stopClip,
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
import {
  humanizeClip,
  quantizeClip,
  transposeClip,
  writeEuclideanRhythm,
} from './definitions/editing.js';
import { writeBassline, writeChordProgression } from './definitions/harmony.js';
import { setMixer } from './definitions/mixer.js';
import { writeDrumPattern } from './definitions/music.js';
import {
  createScene,
  fireScene,
  getSessionInfo,
  setPlayback,
  setTempo,
  setTimeSignature,
  undo,
} from './definitions/session.js';
import {
  createAudioTrack,
  createMidiTrack,
  createReturnTrack,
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
  setPlayback,
  createScene,
  fireScene,
  // Tracks y mixer
  createMidiTrack,
  createAudioTrack,
  createReturnTrack,
  renameTrack,
  setTrackColor,
  getTrack,
  deleteTrack,
  setMixer,
  // Clips
  createMidiClip,
  addNotes,
  getClipNotes,
  replaceClipNotes,
  getClip,
  setClipLoop,
  fireClip,
  stopClip,
  duplicateClipToArrangement,
  createAudioClip,
  // Música de alto nivel
  writeDrumPattern,
  writeChordProgression,
  writeBassline,
  writeEuclideanRhythm,
  transposeClip,
  quantizeClip,
  humanizeClip,
  // Devices y automatización
  loadInstrument,
  loadAudioEffect,
  searchBrowser,
  loadBrowserItem,
  getDeviceParameters,
  setDeviceParameter,
  setDeviceOn,
  writeClipAutomation,
  clearClipAutomation,
  undo,
];

export function createProducerRegistry(): ToolRegistry {
  return new ToolRegistry(PRODUCER_TOOLS);
}

export { clearClipAutomation, writeClipAutomation } from './definitions/automation.js';
export {
  addNotes,
  createAudioClip,
  createMidiClip,
  duplicateClipToArrangement,
  fireClip,
  getClip,
  getClipNotes,
  replaceClipNotes,
  setClipLoop,
  stopClip,
} from './definitions/clips.js';
export {
  humanizeClip,
  quantizeClip,
  transposeClip,
  writeEuclideanRhythm,
} from './definitions/editing.js';
export { setMixer } from './definitions/mixer.js';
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
export { writeBassline, writeChordProgression } from './definitions/harmony.js';
export { writeDrumPattern } from './definitions/music.js';
export {
  createScene,
  fireScene,
  getSessionInfo,
  setPlayback,
  setTempo,
  setTimeSignature,
  undo,
} from './definitions/session.js';
export {
  createAudioTrack,
  createMidiTrack,
  createReturnTrack,
  deleteTrack,
  getTrack,
  renameTrack,
  setTrackColor,
  TRACK_COLORS,
} from './definitions/tracks.js';
export { ToolRegistry } from './registry.js';
export { sessionView } from './session-view.js';
export * from './tool.js';
