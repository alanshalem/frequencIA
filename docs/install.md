# Instalación

## Entorno de desarrollo

Requisitos: Node 24+, pnpm 12+, [uv](https://docs.astral.sh/uv/) y Git.

```sh
pnpm install
(cd remote-script && uv sync)

pnpm lint && pnpm typecheck && pnpm test   # TypeScript
pnpm py:lint && pnpm py:test               # Remote Script (Python)
```

`uv` instala Python 3.12 para el tooling (pytest, ruff, vermin). El Remote Script en sí
corre con el Python embebido de Live, así que `vermin` exige sintaxis compatible con 3.7.

## Usuarios finales

> Se completa en la Fase 7 (instaladores `.exe` / `.dmg`).

Pendiente de documentar:

- Abrir builds sin firmar en Windows (SmartScreen → "Más información" → "Ejecutar de todas formas").
- Abrir builds sin firmar en macOS (Gatekeeper → clic derecho → "Abrir", o
  `xattr -dr com.apple.quarantine`).
- Activar el Remote Script en **Preferences → Link, Tempo & MIDI → Control Surface**.
