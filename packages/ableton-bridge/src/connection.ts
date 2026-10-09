import { homedir } from 'node:os';

import type { AbletonClientOptions } from './client.js';
import {
  DEFAULT_PORT,
  findUserLibrary,
  readScriptConfig,
  remoteScriptDir,
  userLibraryCandidates,
} from './installation.js';

export interface ConnectionOverrides {
  port?: number | undefined;
  token?: string | undefined;
  userLibrary?: string | undefined;
}

export async function resolveUserLibrary(explicit?: string): Promise<string | null> {
  return explicit ?? (await findUserLibrary(userLibraryCandidates(process.platform, homedir())));
}

/** Puerto y token: los explícitos, si no los de frequencia.json instalado, si no los defaults. */
export async function resolveConnectionOptions(
  overrides: ConnectionOverrides = {},
): Promise<AbletonClientOptions> {
  const userLibrary = await resolveUserLibrary(overrides.userLibrary);
  const config = userLibrary === null ? null : await readScriptConfig(remoteScriptDir(userLibrary));
  return {
    port: overrides.port ?? config?.port ?? DEFAULT_PORT,
    token: overrides.token ?? config?.token,
  };
}
