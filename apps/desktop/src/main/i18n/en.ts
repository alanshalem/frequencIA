import type { MainMessageKey } from './es';

export const en: Record<MainMessageKey, string> = {
  'dialog.chooseUserLibrary': "Choose Ableton's User Library",
  'dialog.chooseSamplesFolder': 'Choose a samples folder',
  'ipc.unauthorized': 'Unauthorized origin',
  'ipc.invalidData': 'Invalid data: {detail}',
  'settings.keyStorageUnavailable':
    'This system does not offer encryption to store the API key, so it was not saved. On Linux, install a keyring (for example gnome-keyring).',
  'models.ollamaNoModels': 'Ollama has no installed models (ollama pull gpt-oss:20b)',
  'models.ollamaDown': 'Ollama is not running at {url}. Open it or run "ollama serve".',
  'models.missingApiKey': 'Missing the {provider} API key. Add it in Settings → Model.',
  'models.testOk': 'The model responds and uses tools.',
  'models.testNoTool': 'The model responded but did not use the tool: it cannot control Live.',
  'library.indexResult': '{folder}: {added} new, {updated} updated, {removed} removed',
  'library.indexFailed': '{folder}: could not be indexed ({message})',
  'quickloop.emptyLibrary': 'The library is empty: add a samples folder in Library.',
  'quickloop.noSamples': 'No samples fit {categories} at {tempo} BPM.',
  'chat.busy': 'This conversation is already responding. Wait or press Stop.',
};
