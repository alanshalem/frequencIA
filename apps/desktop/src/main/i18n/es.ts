// Catálogo en español de los textos del proceso main; `en.ts` debe tener exactamente las mismas claves.
export const es = {
  'dialog.chooseUserLibrary': 'Elegí la User Library de Ableton',
  'dialog.chooseSamplesFolder': 'Elegí una carpeta de samples',
  'ipc.unauthorized': 'Origen no autorizado',
  'ipc.invalidData': 'Datos inválidos: {detail}',
  'settings.keyStorageUnavailable':
    'Este sistema no ofrece cifrado para guardar la API key, así que no se guardó. En Linux, instalá un keyring (por ejemplo gnome-keyring).',
  'models.ollamaNoModels': 'Ollama no tiene modelos instalados (ollama pull gpt-oss:20b)',
  'models.ollamaDown': 'Ollama no está corriendo en {url}. Abrilo o ejecutá "ollama serve".',
  'models.missingApiKey': 'Falta la API key de {provider}. Cargala en Ajustes → Modelo.',
  'models.testOk': 'El modelo responde y usa tools.',
  'models.testNoTool': 'El modelo respondió pero no usó la tool: no sirve para controlar Live.',
  'library.indexResult': '{folder}: {added} nuevos, {updated} actualizados, {removed} quitados',
  'library.indexFailed': '{folder}: no se pudo indexar ({message})',
  'quickloop.emptyLibrary': 'La librería está vacía: agregá una carpeta de samples en Librería.',
  'quickloop.noSamples': 'No hay samples que sirvan para {categories} a {tempo} BPM.',
  'chat.busy': 'Esta conversación ya está respondiendo. Esperá o tocá Detener.',
} as const;

export type MainMessageKey = keyof typeof es;
