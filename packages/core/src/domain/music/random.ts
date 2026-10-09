/** Generador pseudoaleatorio en [0, 1). Con la misma seed devuelve la misma secuencia. */
export type Random = () => number;

/** mulberry32: chico, rápido y suficiente para música (no es criptográfico). */
export function createRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seed nueva para cuando el usuario no pide una (se devuelve para poder reproducir). */
export function newSeed(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

/** Valor uniforme en [-amount, amount]. */
export function jitter(random: Random, amount: number): number {
  return (random() * 2 - 1) * amount;
}
