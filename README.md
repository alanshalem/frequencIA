# frequencIA

Asistente de producción con IA para Ableton Live 11/12. Proyecto educativo: ver
[`SPEC.md`](SPEC.md).

## Estructura

```
apps/desktop/          # Electron (Fase 3)
packages/
  ableton-bridge/      # cliente TCP + protocolo (zod)
  core/                # dominio, tools, prompts (Fase 2)
  agent/               # loop del agente + CLI (Fase 2)
  llm/                 # registry de modelos + factory (Fase 2)
  sample-library/      # indexador + SQLite (Fase 6)
  mcp-server/          # adaptador MCP stdio (Fase 4)
remote-script/
  FrequencIA/          # Remote Script (Python 3.7+, solo stdlib)
  tests/               # pytest con fakes del LOM
protocol/
  schemas/             # JSON Schema: fuente de verdad TS ↔ Python
  fixtures/            # casos válidos/inválidos que validan ambos lados
docs/
```

Los paquetes se crean en la fase que los necesita (YAGNI).

## Desarrollo

Ver [`docs/install.md`](docs/install.md).

## Decisiones

| Decisión                                               | Por qué                                                                                                                    |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Electron (no Tauri)                                    | AI SDK, MCP SDK y el cliente TCP son Node: un solo runtime, sin sidecars.                                                  |
| Paquetes internos consumidos como fuente TS            | Sin paso de build por paquete; electron-vite / tsx bundlean.                                                               |
| TypeScript 6.0.x                                       | typescript-eslint 8 todavía no soporta TS 7.                                                                               |
| Contrato por fixtures compartidos                      | Python no puede usar `jsonschema` dentro de Live; ambos lados se testean contra los mismos casos.                          |
| `vermin -t=3.7-` en CI                                 | No hay Python 3.7 en los runners; vermin garantiza la sintaxis para Live 11.                                               |
| Drenar la cola en `update_display` (Fase 1)            | Live lo llama periódicamente en el main thread; un loop con `schedule_message` muere si una excepción corta el reagendado. |
| Validador mínimo de JSON Schema en Python              | Live no permite instalar `jsonschema`: los params se validan en runtime contra los mismos schemas que TS.                  |
| `pnpm fake-live`                                       | El Remote Script real sobre fakes del LOM: CLI, test de interop en CI y desarrollo sin Live.                               |
| Paquete `agent` aparte                                 | El loop lo usan la CLI (Fase 2) y Electron (Fase 3); `core` no depende del AI SDK.                                         |
| MCP vía `ELECTRON_RUN_AS_NODE` (a confirmar en Fase 4) | El usuario no necesita Node, y `better-sqlite3` queda compilado para la ABI de Electron.                                   |
| Quick Loop carga samples en Simpler/Drum Rack (Fase 6) | Crear audio clips desde archivo no tiene API confiable en Live 11/12; MIDI + Simpler es más editable.                      |
