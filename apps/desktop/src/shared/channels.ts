// Sin dependencias: lo importan main y preload (que no debe arrastrar zod).
export const EVENT_CHANNELS = {
  chat: 'chat:event',
  live: 'live:status',
  library: 'library:status',
} as const;

/** Protocolo propio para escuchar samples indexados desde el renderer (sandbox, sin file://). */
export const SAMPLE_SCHEME = 'frequencia-sample';
