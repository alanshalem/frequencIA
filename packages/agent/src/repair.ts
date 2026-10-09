/**
 * gpt-oss (y otros modelos con el formato "harmony") a veces mandan el nombre de la tool con
 * restos del formato: "functions.create_track", "func=functions.create_track",
 * "create_track<|channel|>commentary". Si lo que queda es una tool real, se corrige.
 */
export function canonicalToolName(name: string, available: readonly string[]): string | null {
  if (available.includes(name)) return name;
  const cleaned = name.split('<|')[0] ?? name;
  const last =
    cleaned
      .split(/[.=:/\s]+/)
      .filter(Boolean)
      .at(-1) ?? '';
  return available.includes(last) ? last : null;
}
