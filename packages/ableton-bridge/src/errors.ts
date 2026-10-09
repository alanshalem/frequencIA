import type { ErrorCode } from './protocol/envelope.js';

/**
 * Códigos del protocolo más los del lado cliente:
 * - CONNECTION: no se pudo conectar, o se cortó la conexión.
 * - INVALID_RESPONSE: el script respondió algo que no cumple el contrato.
 * - ABORTED: el llamador canceló (Live igual puede ejecutar el comando).
 */
export type AbletonErrorCode = ErrorCode | 'CONNECTION' | 'INVALID_RESPONSE' | 'ABORTED';

export class AbletonError extends Error {
  readonly code: AbletonErrorCode;

  constructor(code: AbletonErrorCode, message: string) {
    super(message);
    this.name = 'AbletonError';
    this.code = code;
  }
}
