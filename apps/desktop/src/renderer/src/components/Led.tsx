export type LedState = 'ok' | 'error' | 'busy' | 'off';

const COLORS: Record<LedState, string> = {
  ok: 'bg-led-ok',
  error: 'bg-led-error',
  busy: 'bg-amber led-pulse',
  off: 'bg-muted/40',
};

/** LED de estado, como en el hardware: un punto de color con su significado para lectores. */
export function Led({ state, label }: { state: LedState; label: string }) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={`inline-block size-2 shrink-0 rounded-full ${COLORS[state]}`}
    />
  );
}
