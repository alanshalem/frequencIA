import { addNotes, createMidiClip, getClipNotes } from './definitions/clips.js';
import { writeDrumPattern } from './definitions/music.js';
import { getSessionInfo, setTempo, undo } from './definitions/session.js';
import { createMidiTrack } from './definitions/tracks.js';
import { ToolRegistry } from './registry.js';
import type { Tool } from './tool.js';

export const PRODUCER_TOOLS: readonly Tool[] = [
  getSessionInfo,
  setTempo,
  createMidiTrack,
  createMidiClip,
  addNotes,
  getClipNotes,
  writeDrumPattern,
  undo,
];

export function createProducerRegistry(): ToolRegistry {
  return new ToolRegistry(PRODUCER_TOOLS);
}

export { addNotes, createMidiClip, getClipNotes } from './definitions/clips.js';
export { writeDrumPattern } from './definitions/music.js';
export { getSessionInfo, setTempo, undo } from './definitions/session.js';
export { createMidiTrack } from './definitions/tracks.js';
export { ToolRegistry } from './registry.js';
export { sessionView } from './session-view.js';
export * from './tool.js';
