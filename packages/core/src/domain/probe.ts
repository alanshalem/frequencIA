/**
 * Sonda en vivo por plugin (Max for Live "FrequencIA Probe"): mide la señal antes y después de
 * cada device de un track y la manda por UDP. Este es el puerto que escucha esos mensajes.
 */

/** Nombre del device de Max for Live y de su item en el browser. */
export const PROBE_DEVICE_NAME = 'FrequencIA Probe';
/** Piso de los dB que manda la sonda (silencio). */
export const PROBE_SILENCE_DB = -120;

/** Un mensaje `/frequencia/probe` ya decodificado. Los niveles están en dB. */
export interface ProbeSample {
  probeId: number;
  peakDb: number;
  rmsDb: number;
  /** Aproximado: sobremuestreo 4x con interpolación, no el filtro de ITU-R BS.1770. */
  truePeakDb: number;
  /** Muestras con |x| >= 1.0 desde el mensaje anterior. */
  clipped: number;
  /** Correlación L/R en [-1, 1] (1 si hay silencio). */
  correlation: number;
}

/**
 * Escucha las sondas. `ensureListening` abre el socket (una sola vez) y devuelve el puerto UDP
 * al que tienen que mandar; `collect` junta lo que llega durante `seconds`.
 */
export interface ProbeSession {
  ensureListening(): Promise<number>;
  collect(seconds: number): Promise<ProbeSample[]>;
}

/** Resultado de medir un device: lo que entra (sonda antes) y lo que sale (sonda después). */
export interface DeviceProbeResult {
  trackName: string;
  /** Índice del device en el track, sin contar las sondas. */
  deviceIndex: number;
  deviceName: string;
  /** Mensajes recibidos de la sonda de entrada y de la de salida. */
  samples: { input: number; output: number };
  /** RMS medio (en potencia) de lo que llegó en la medición; -120 = silencio. */
  inputRmsDb: number;
  outputRmsDb: number;
  /**
   * Salida menos entrada, en dB RMS (positivo = el device agrega nivel). null si no había señal
   * en la entrada (no se puede comparar) o si falta alguna de las dos sondas.
   */
  gainDb: number | null;
  /** Muestras recortadas en la sonda de entrada y de salida. */
  inputClipped: number;
  outputClipped: number;
  /** Muestras recortadas que aparecen en la salida y no en la entrada. */
  clippedProduced: number;
  inputTruePeakDb: number;
  outputTruePeakDb: number;
  /** Máximo true peak de la salida. */
  maxTruePeakDb: number;
}
