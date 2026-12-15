# Modelos por rol y prompt caching

frequencIA puede usar un modelo distinto para cada rol del agente. Sin configurar ningún rol,
todo corre con el modelo principal, igual que antes.

| Rol         | Qué hace                                        | Cuándo se usa                                    |
| ----------- | ----------------------------------------------- | ------------------------------------------------ |
| `planner`   | Decide el plan (estructura de la canción).      | Primer paso de cada pedido del usuario.          |
| `executor`  | Llama a las tools de Ableton y corrige errores. | Pasos siguientes del pedido (y tras aprobar).    |
| `compactor` | Resumir el historial.                           | **Sin uso**: el historial se compacta en código. |

El agente no resume el historial con un modelo: `compactHistory` (`packages/agent/src/history.ts`)
descarta de forma determinista los pasos intermedios de los turnos viejos. Por eso el rol
`compactor` se puede configurar, pero hoy nadie lo consulta.

Un rol es `{ provider, modelId, effort }`; un rol sin definir usa el modelo principal.

## App de escritorio

Ajustes → Modelo → **Modelo por rol**: por cada rol, proveedor, modelo y razonamiento
(`Igual que el principal` lo deja sin definir). Se guarda en `settings.roles`; las API keys
son las de cada proveedor.

## CLI

```
pnpm agent "armá un beat" \
  --planner anthropic/claude-opus-5-5@medium \
  --executor ollama/gpt-oss:20b
```

Formato: `proveedor/modelo[@esfuerzo]` (`low | medium | high`). `--planner`, `--executor` y
`--compactor` son opcionales. Los proveedores de cada rol validan su API key (o Ollama
instalado) antes de empezar.

## Prompt caching (Anthropic)

Con un modelo de Anthropic (principal o de algún rol), el prompt de sistema y el último elemento
del listado de tools se marcan con `providerOptions.anthropic.cacheControl = { type: 'ephemeral' }`.
El corte en la última tool cubre todo el listado. Con otros proveedores no se envía nada.
