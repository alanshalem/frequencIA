import type { FrequenciaApi, InvokeChannel, InvokeInput, InvokeOutputs } from '../../shared/ipc';

declare global {
  interface Window {
    frequencia: FrequenciaApi;
  }
}

/** invoke tipado: devuelve el valor o lanza con el mensaje de main. */
export async function call<C extends InvokeChannel>(
  channel: C,
  ...input: InvokeInput<C> extends undefined ? [] : [InvokeInput<C>]
): Promise<InvokeOutputs[C]> {
  const result = await window.frequencia.invoke(channel, ...input);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
}
