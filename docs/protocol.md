# Protocolo app ↔ Remote Script (v1)

Fuente de verdad: [`protocol/schemas/`](../protocol/schemas). Los fixtures de
[`protocol/fixtures/`](../protocol/fixtures) los validan **ambos** lados (Vitest + ajv/zod
en TS, pytest + jsonschema/`protocol.py` en Python). Si un lado diverge, el CI falla.

## Transporte

- TCP **solo en `127.0.0.1`**, puerto por defecto `9877` (configurable).
- Framing: **JSON por línea** (UTF-8, terminado en `\n`). Un mensaje = una línea.
- El script acepta varios clientes a la vez (app + servidor MCP).
- Los comandos se ejecutan **serializados**, en orden de llegada, en el main thread de Live.
  Igual, el cliente debe correlacionar respuestas por `id` y no asumir orden.

## Sobre

```jsonc
// request (cliente → script)
{ "v": 1, "id": "uuid", "cmd": "create_midi_track", "params": { "index": -1, "name": "Bass" } }
// respuesta ok
{ "v": 1, "id": "uuid", "ok": true, "result": { "track_index": 4 } }
// respuesta error
{ "v": 1, "id": "uuid", "ok": false, "error": { "code": "NOT_FOUND", "message": "..." } }
```

| Campo    | Regla                                                                       |
| -------- | --------------------------------------------------------------------------- |
| `v`      | Entero `1`. Otra versión → `BAD_REQUEST`.                                   |
| `id`     | String de 1 a 64 caracteres, elegido por el cliente.                        |
| `cmd`    | `snake_case` (`^[a-z][a-z0-9_]*$`).                                         |
| `params` | Objeto JSON (puede ser `{}`).                                               |
| `result` | Cualquier valor JSON, obligatorio en respuestas ok (puede ser `null`).      |
| `id` err | `null` solo si el request no se pudo parsear y no había un `id` utilizable. |

No se admiten campos extra en el sobre.

## Códigos de error

| Código         | Cuándo                                                              |
| -------------- | ------------------------------------------------------------------- |
| `BAD_REQUEST`  | JSON inválido, sobre inválido o `params` que no cumplen el schema.  |
| `NOT_FOUND`    | Comando desconocido o recurso inexistente (track, clip, device…).   |
| `UNSUPPORTED`  | La versión de Live no expone una API confiable para lo pedido.      |
| `TIMEOUT`      | El main thread de Live no procesó el comando a tiempo (≈10 s).      |
| `UNAUTHORIZED` | Hay token configurado y la conexión no se autenticó (ver abajo).    |
| `INTERNAL`     | Excepción inesperada. Live nunca crashea: se captura y se devuelve. |

`UNAUTHORIZED` es un agregado respecto de la spec original, necesario para el token compartido.

## Autenticación (token compartido)

> Se implementa en la Fase 1.

Al instalar el Remote Script, la app genera un token aleatorio y lo escribe junto al
script. Si el archivo existe, **el primer request de cada conexión debe ser `hello` con
`params.token`**. Cualquier otro request previo, o un token incorrecto, recibe `UNAUTHORIZED`
y la conexión se cierra. La app y el servidor MCP leen el mismo archivo.

## Comandos

Cada comando tendrá su schema en `protocol/schemas/commands/<cmd>.schema.json` (con
`params` y `result`). Se documentan acá a medida que se implementan, fase por fase.
