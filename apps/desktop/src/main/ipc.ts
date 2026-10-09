import { ipcMain, type IpcMainInvokeEvent } from 'electron';
import { z } from 'zod';

import {
  invokeInputs,
  type InvokeChannel,
  type InvokeOutputs,
  type ParsedInput,
  type Result,
} from '../shared/ipc';

export type Handlers = {
  [C in InvokeChannel]: (input: ParsedInput<C>) => Promise<InvokeOutputs[C]> | InvokeOutputs[C];
};

/**
 * Registra todos los canales. Cada input se valida con zod antes de llegar al handler, y
 * solo se aceptan llamadas de la página de la app. Los errores vuelven como Result.
 */
export function registerIpc(
  handlers: Handlers,
  isTrustedSender: (event: IpcMainInvokeEvent) => boolean,
): void {
  for (const channel of Object.keys(invokeInputs) as InvokeChannel[]) {
    ipcMain.handle(channel, async (event, raw: unknown): Promise<Result<unknown>> => {
      if (!isTrustedSender(event)) return failure('Origen no autorizado');
      const parsed = invokeInputs[channel].safeParse(raw);
      if (!parsed.success) return failure(`Datos inválidos: ${z.prettifyError(parsed.error)}`);
      try {
        const handler = handlers[channel] as (input: unknown) => unknown;
        return { ok: true, value: await handler(parsed.data) };
      } catch (error) {
        return failure(error instanceof Error ? error.message : String(error));
      }
    });
  }
}

function failure(message: string): Result<never> {
  return { ok: false, error: { message } };
}
