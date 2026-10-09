import type { ParameterChangeSpec } from '../model.js';

/*
 * Recetas de sound design con devices nativos. Los nombres y valores son los que muestra
 * Live 12.4.1 (verificados contra live-12.4.1-parameters.json en los tests). Cada cambio es
 * opcional: si otra versión de Live no tiene un parámetro, se saltea y se informa.
 */

/** Cambio de parámetro por nombre, con el valor como lo muestra Live ("800 Hz", "Saw 32"). */
function set(name: string | string[], value: string): ParameterChangeSpec {
  return {
    parameter: Array.isArray(name) ? name : [name],
    value: { displayValue: value },
    optional: true,
  };
}

export type RecipeInstrument = 'Operator' | 'Wavetable';

/** class_name de cada instrumento en Live (para reconocerlo en un track). */
export const INSTRUMENT_CLASS: Record<RecipeInstrument, string> = {
  Operator: 'Operator',
  Wavetable: 'InstrumentVector',
};

/** Clases de instrumentos (incluye racks y samplers): un track con uno de estos ya suena. */
export const INSTRUMENT_CLASSES = new Set([
  'Operator',
  'InstrumentVector',
  'Drift',
  'UltraAnalog',
  'InstrumentMeld',
  'OriginalSimpler',
  'MultiSampler',
  'DrumGroupDevice',
  'InstrumentGroupDevice',
  'Collision',
  'StringStudio',
  'LoungeLizard',
  'InstrumentImpulse',
  'PluginDevice',
  'MxDeviceInstrument',
]);

export interface SoundRecipe {
  instrument: RecipeInstrument;
  /** Para qué sirve (lo ve el modelo en la lista de recetas). */
  role: string;
  changes: ParameterChangeSpec[];
}

export const SOUND_RECIPES = {
  rubber_bass: {
    instrument: 'Operator',
    role: 'bouncy rubbery FM bass (high-tech minimal)',
    changes: [
      set('Algorithm', 'Alg. 1'),
      set('Osc-A Wave', 'Sine'),
      set('Osc-B On', 'On'),
      set('B Coarse', '1'),
      set('Osc-B Level', '-14 dB'),
      set('Be Attack', '0.00 ms'),
      set('Be Decay', '90.0 ms'),
      set('Be Sustain', '-40 dB'),
      set('Ae Attack', '0.00 ms'),
      set('Ae Decay', '300 ms'),
      set('Ae Sustain', '-12 dB'),
      set('Ae Release', '40.0 ms'),
      set('Filter On', 'On'),
      set('Filter Type', 'Lowpass'),
      set('Filter Freq', '1.20 kHz'),
      set('Filter Res', '15 %'),
      set('Glide On', 'On'),
      set('Glide Time', '25.0 ms'),
      set('Tone', '40 %'),
    ],
  },
  sub_bass: {
    instrument: 'Operator',
    role: 'clean sine sub under the kick',
    changes: [
      set('Osc-A Wave', 'Sine'),
      set('Osc-B On', 'Off'),
      set('Ae Attack', '2.00 ms'),
      set('Ae Decay', '1.00 s'),
      set('Ae Sustain', '0.0 dB'),
      set('Ae Release', '60.0 ms'),
      set('Filter On', 'Off'),
      set('Tone', '0 %'),
      set('Glide On', 'On'),
      set('Glide Time', '15.0 ms'),
    ],
  },
  acid_bass: {
    instrument: 'Operator',
    role: 'squelchy acid line (resonant filter envelope)',
    changes: [
      set('Osc-A Wave', 'Saw 32'),
      set('Osc-B On', 'Off'),
      set('Filter On', 'On'),
      set('Filter Type', 'Lowpass'),
      set('Filter Circuit - LP/HP', 'MS2'),
      set('Filter Slope', '24 dB'),
      set('Filter Freq', '350 Hz'),
      set('Filter Res', '70 %'),
      set('Filter Drive', '6.00 dB'),
      set('Fe Amount', '60 %'),
      set('Fe Attack', '0.00 ms'),
      set('Fe Decay', '220 ms'),
      set('Fe Sustain', '0.0 %'),
      set('Ae Decay', '400 ms'),
      set('Ae Sustain', '-6 dB'),
      set('Glide On', 'On'),
      set('Glide Time', '60.0 ms'),
    ],
  },
  laser_blip: {
    instrument: 'Operator',
    role: 'short laser blips and zaps',
    changes: [
      set('Osc-A Wave', 'Sine'),
      set('Osc-B On', 'On'),
      set('B Coarse', '3'),
      set('Osc-B Level', '-6 dB'),
      set('Be Decay', '60.0 ms'),
      set('Be Sustain', '-40 dB'),
      set('Ae Attack', '0.00 ms'),
      set('Ae Decay', '70.0 ms'),
      set('Ae Sustain', '-40 dB'),
      set('Ae Release', '40.0 ms'),
      set('Pe On', 'On'),
      set('Pe Init', '+24 st'),
      set('Pe Peak', '+24 st'),
      set('Pe Decay', '80.0 ms'),
      set('Pe Sustain', '0 st'),
      set('Filter On', 'Off'),
    ],
  },
  fm_bell: {
    instrument: 'Operator',
    role: 'glassy FM bell or mallet for melodies',
    changes: [
      set('Algorithm', 'Alg. 1'),
      set('Osc-A Wave', 'Sine'),
      set('Osc-B On', 'On'),
      set('B Coarse', '3'),
      set('Osc-B Level', '-10 dB'),
      set('Be Decay', '800 ms'),
      set('Be Sustain', '-40 dB'),
      set('Ae Attack', '0.00 ms'),
      set('Ae Decay', '1.50 s'),
      set('Ae Sustain', '-40 dB'),
      set('Ae Release', '800 ms'),
      set('Filter On', 'Off'),
    ],
  },
  noise_riser: {
    instrument: 'Operator',
    role: 'white-noise riser for builds (automate its filter)',
    changes: [
      set('Osc-A Wave', 'Noise White'),
      set('Osc-B On', 'Off'),
      set('Ae Attack', '4.00 s'),
      set('Ae Sustain', '0.0 dB'),
      set('Ae Release', '600 ms'),
      set('Filter On', 'On'),
      set('Filter Type', 'Lowpass'),
      set('Filter Freq', '400 Hz'),
      set('Filter Res', '40 %'),
    ],
  },
  growl_bass: {
    instrument: 'Wavetable',
    role: 'grinding, growling mid bass',
    changes: [
      set('Osc 1 Pos', '55.0 %'),
      set('Sub On', 'On'),
      set('Sub Gain', '-6.0 dB'),
      set('Flt 1 Type', 'Lowpass'),
      set('Flt 1 LP/HP', 'MS2'),
      set('Flt 1 Slope', '24'),
      set('Flt 1 Freq', '700 Hz'),
      set('Flt 1 Res', '35.0 %'),
      set('Flt 1 Drive', '8.00 dB'),
      set('Amp Attack', '1.00 ms'),
      set('Amp Decay', '350 ms'),
      set('Amp Sustain', '-8.0 dB'),
      set('Amp Release', '60.0 ms'),
      set('Unison Amount', '35 %'),
      set('Glide', '20.0 ms'),
    ],
  },
  pluck: {
    instrument: 'Wavetable',
    role: 'short bright pluck for arps and hooks',
    changes: [
      set('Osc 1 Pos', '30.0 %'),
      set('Flt 1 Type', 'Lowpass'),
      set('Flt 1 Freq', '3.00 kHz'),
      set('Flt 1 Res', '20.0 %'),
      set('Amp Attack', '0.50 ms'),
      set('Amp Decay', '220 ms'),
      set('Amp Sustain', '-40 dB'),
      set('Amp Release', '120 ms'),
    ],
  },
  trance_lead: {
    instrument: 'Wavetable',
    role: 'wide detuned lead for big melodies',
    changes: [
      set('Osc 1 Pos', '20.0 %'),
      set('Osc 2 On', 'On'),
      set('Osc 2 Detune', '12 ct'),
      set('Osc 2 Pos', '40.0 %'),
      set('Flt 1 Type', 'Lowpass'),
      set('Flt 1 Freq', '4.50 kHz'),
      set('Flt 1 Res', '15.0 %'),
      set('Amp Attack', '2.00 ms'),
      set('Amp Decay', '450 ms'),
      set('Amp Sustain', '-6.0 dB'),
      set('Amp Release', '250 ms'),
      set('Unison Amount', '40 %'),
      set('Glide', '30.0 ms'),
    ],
  },
  dark_pad: {
    instrument: 'Wavetable',
    role: 'slow dark pad or strings bed',
    changes: [
      set('Osc 1 Pos', '70.0 %'),
      set('Osc 2 On', 'On'),
      set('Osc 2 Detune', '-8 ct'),
      set('Flt 1 Type', 'Lowpass'),
      set('Flt 1 Freq', '1.20 kHz'),
      set('Flt 1 Res', '10.0 %'),
      set('Amp Attack', '800 ms'),
      set('Amp Decay', '2.00 s'),
      set('Amp Sustain', '-3.0 dB'),
      set('Amp Release', '2.50 s'),
      set('Unison Amount', '50 %'),
    ],
  },
  stab: {
    instrument: 'Wavetable',
    role: 'short chord stab',
    changes: [
      set('Osc 1 Pos', '45.0 %'),
      set('Flt 1 Type', 'Lowpass'),
      set('Flt 1 Freq', '2.50 kHz'),
      set('Flt 1 Res', '25.0 %'),
      set('Amp Attack', '1.00 ms'),
      set('Amp Decay', '180 ms'),
      set('Amp Sustain', '-40 dB'),
      set('Amp Release', '150 ms'),
    ],
  },
} as const satisfies Record<string, SoundRecipe>;

export type SoundRecipeName = keyof typeof SOUND_RECIPES;
export const SOUND_RECIPE_NAMES = Object.keys(SOUND_RECIPES) as SoundRecipeName[];

export interface ChainDevice {
  device: string;
  changes: ParameterChangeSpec[];
}

const highPass = (frequency: string): ChainDevice => ({
  device: 'EQ Eight',
  changes: [
    set('1 Filter On A', 'On'),
    set('1 Filter Type A', 'High Pass 48dB'),
    set('1 Frequency A', frequency),
  ],
});

// Compresor que también sirve para el sidechain desde el kick.
const pumpCompressor: ChainDevice = {
  device: 'Compressor',
  changes: [
    set('Threshold', '-20.0 dB'),
    set('Ratio', '4.00 : 1'),
    set('Attack', '1.00 ms'),
    set('Release', '120 ms'),
  ],
};

export interface EffectChain {
  role: string;
  devices: ChainDevice[];
}

export const EFFECT_CHAINS = {
  drum_bus: {
    role: 'glue and punch for the drums',
    devices: [
      {
        device: 'Drum Buss',
        changes: [set('Drive', '25 %'), set('Crunch', '15 %'), set('Boom Amt', '15 %')],
      },
      {
        device: 'Glue Compressor',
        changes: [set('Threshold', '-10.0 dB'), set('Ratio', '4'), set('Output', '2.00 dB')],
      },
    ],
  },
  bass: {
    role: 'clean low end, warmth and control (sidechain-ready)',
    devices: [
      highPass('30.0 Hz'),
      { device: 'Saturator', changes: [set('Drive', '4.0 dB'), set('Type', 'Analog Clip')] },
      pumpCompressor,
    ],
  },
  growl: {
    role: 'distortion and filter movement for mid basses (sidechain-ready)',
    devices: [
      highPass('100 Hz'),
      {
        device: 'Roar',
        changes: [
          set('Drive', '8.0 dB'),
          set('Shaper 1 Type', 'Tube Preamp'),
          set('Shaper 1 Amt', '45.0 %'),
        ],
      },
      {
        device: 'Auto Filter',
        changes: [
          set('Filter Type', 'Low-pass'),
          set('Frequency', '1.50 kHz'),
          set('Resonance', '25.0 %'),
          set('LFO Amount', '20.0 %'),
        ],
      },
      pumpCompressor,
    ],
  },
  lead: {
    role: 'space for leads: dotted-eighth echo and a short hall',
    devices: [
      highPass('150 Hz'),
      {
        device: 'Echo',
        changes: [
          set('L Sync', 'On'),
          set('L Sync Mode', 'Dotted'),
          set('Feedback', '35 %'),
          set('Dry Wet', '18 %'),
        ],
      },
      {
        device: 'Hybrid Reverb',
        changes: [set('Algo Type', 'Dark Hall'), set('Decay', '2.50 s'), set('Dry/Wet', '15 %')],
      },
    ],
  },
  pluck: {
    role: 'width and echoes for plucks and blips',
    devices: [
      highPass('180 Hz'),
      {
        device: 'Echo',
        changes: [set('L Sync Mode', 'Dotted'), set('Feedback', '40 %'), set('Dry Wet', '25 %')],
      },
      {
        device: 'Chorus-Ensemble',
        changes: [set('Mode', 'Chorus'), set('Amount', '30 %'), set('Dry/Wet', '25 %')],
      },
    ],
  },
  pad: {
    role: 'wide, deep pads (sidechain-ready)',
    devices: [
      highPass('220 Hz'),
      { device: 'Chorus-Ensemble', changes: [set('Mode', 'Ensemble'), set('Dry/Wet', '35 %')] },
      {
        device: 'Hybrid Reverb',
        changes: [
          set('Algo Type', 'Dark Hall'),
          set('Decay', '6.00 s'),
          set('Size', '80 %'),
          set('Dry/Wet', '40 %'),
        ],
      },
      pumpCompressor,
    ],
  },
  movement: {
    role: 'slow filter motion so a part never sits still',
    devices: [
      {
        device: 'Auto Filter',
        changes: [
          set('Filter Type', 'Low-pass'),
          set('Frequency', '2.50 kHz'),
          set('LFO Amount', '25.0 %'),
          set('LFO Wave', 'Sine'),
        ],
      },
    ],
  },
  reverb_return: {
    role: 'shared reverb on a return track (100% wet)',
    devices: [
      highPass('250 Hz'),
      {
        device: 'Hybrid Reverb',
        changes: [set('Algo Type', 'Dark Hall'), set('Decay', '3.50 s'), set('Dry/Wet', '100 %')],
      },
    ],
  },
  delay_return: {
    role: 'shared dotted-eighth delay on a return track (100% wet)',
    devices: [
      highPass('300 Hz'),
      {
        device: 'Echo',
        changes: [
          set('L Sync', 'On'),
          set('L Sync Mode', 'Dotted'),
          set('Feedback', '45 %'),
          set('Dry Wet', '100 %'),
        ],
      },
    ],
  },
  master: {
    role: 'master bus: rumble cut, gentle glue and a safety limiter',
    devices: [
      highPass('25.0 Hz'),
      {
        device: 'Glue Compressor',
        changes: [set('Threshold', '-6.00 dB'), set('Ratio', '2'), set('Output', '1.00 dB')],
      },
      { device: 'Limiter', changes: [set('Ceiling', '-0.3 dB')] },
    ],
  },
} as const satisfies Record<string, EffectChain>;

export type EffectChainName = keyof typeof EFFECT_CHAINS;
export const EFFECT_CHAIN_NAMES = Object.keys(EFFECT_CHAINS) as EffectChainName[];

/** Devices de compresión cuyo sidechain se puede rutear. */
export const SIDECHAIN_DEVICES = new Set(['Compressor', 'Glue Compressor']);
