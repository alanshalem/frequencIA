import type { ClipNotes, CreatedClip, CreatedTrack, Note, SessionInfo } from './model.js';

/**
 * Puerto hacia Live. Implementaciones: ableton-bridge (TCP real) y FakeAbletonGateway (tests).
 * Los errores se reportan como GatewayError.
 */
export interface AbletonGateway {
  getSessionInfo(): Promise<SessionInfo>;
  setTempo(bpm: number): Promise<number>;
  createMidiTrack(options: { index?: number; name?: string }): Promise<CreatedTrack>;
  createMidiClip(options: {
    trackIndex: number;
    sceneIndex: number;
    /** En beats. */
    length: number;
    name?: string;
    /** Si vienen, se agregan en el mismo paso de undo que la creación del clip. */
    notes?: Note[];
  }): Promise<CreatedClip>;
  /** Devuelve cuántas notas agregó. */
  addNotes(trackIndex: number, sceneIndex: number, notes: Note[]): Promise<number>;
  getClipNotes(trackIndex: number, sceneIndex: number): Promise<ClipNotes>;
  /** Deshace el último paso de undo de Live. false si no había nada. */
  undo(): Promise<boolean>;
}

/**
 * Error de una operación sobre Live. `code` sigue los códigos del protocolo
 * (BAD_REQUEST, NOT_FOUND, UNSUPPORTED, TIMEOUT, ...) o los del cliente (CONNECTION, ...).
 */
export class GatewayError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'GatewayError';
    this.code = code;
  }
}
