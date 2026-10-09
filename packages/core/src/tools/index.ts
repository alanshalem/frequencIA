import { addNotes, createMidiClip, getClipNotes } from './definitions/clips.js';
import {
  getDeviceParameters,
  loadAudioEffect,
  loadBrowserItem,
  loadInstrument,
  searchBrowser,
  setDeviceOn,
  setDeviceParameter,
} from './definitions/devices.js';
import { writeBassline, writeChordProgression } from './definitions/harmony.js';
import { writeDrumPattern } from './definitions/music.js';
import { getSessionInfo, setTempo, undo } from './definitions/session.js';
import { createMidiTrack, renameTrack, setTrackColor } from './definitions/tracks.js';
import { ToolRegistry } from './registry.js';
import type { Tool } from './tool.js';

export const PRODUCER_TOOLS: readonly Tool[] = [
  getSessionInfo,
  setTempo,
  createMidiTrack,
  renameTrack,
  setTrackColor,
  createMidiClip,
  addNotes,
  getClipNotes,
  writeDrumPattern,
  writeChordProgression,
  writeBassline,
  loadInstrument,
  loadAudioEffect,
  searchBrowser,
  loadBrowserItem,
  getDeviceParameters,
  setDeviceParameter,
  setDeviceOn,
  undo,
];

export function createProducerRegistry(): ToolRegistry {
  return new ToolRegistry(PRODUCER_TOOLS);
}

export { addNotes, createMidiClip, getClipNotes } from './definitions/clips.js';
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
export { getSessionInfo, setTempo, undo } from './definitions/session.js';
export { createMidiTrack, renameTrack, setTrackColor, TRACK_COLORS } from './definitions/tracks.js';
export { ToolRegistry } from './registry.js';
export { sessionView } from './session-view.js';
export * from './tool.js';
