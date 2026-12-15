// Instaladores de frequencIA: NSIS (Windows) y DMG (macOS, arm64 y x64).
//
// Firma: sin certificados los builds salen sin firmar (ver docs/install.md). Para firmar, CI
// define estas variables y electron-builder las usa solo:
//   Windows  CSC_LINK (PFX en base64) + CSC_KEY_PASSWORD
//   macOS    CSC_LINK (P12 "Developer ID Application") + CSC_KEY_PASSWORD
//            APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID (notarización)

// GitHub pasa los secretos que no existen como texto vacío, y electron-builder toma
// CSC_LINK="" como la ruta de un certificado: las variables vacías se descartan.
for (const name of [
  'CSC_LINK',
  'CSC_KEY_PASSWORD',
  'WIN_CSC_LINK',
  'WIN_CSC_KEY_PASSWORD',
  'APPLE_ID',
  'APPLE_APP_SPECIFIC_PASSWORD',
  'APPLE_TEAM_ID',
]) {
  if (process.env[name] === '') Reflect.deleteProperty(process.env, name);
}

const signed = Boolean(process.env.CSC_LINK);
const notarize = signed && Boolean(process.env.APPLE_TEAM_ID);

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'io.github.alanshalem.frequencia',
  productName: 'frequencIA',
  copyright: 'Copyright © 2026 Alan Shalem',
  directories: { output: 'dist', buildResources: 'build' },
  // electron-vite bundlea main, preload y renderer: la app no necesita node_modules.
  files: ['out/**', 'package.json'],
  npmRebuild: false,
  asar: true,
  // El Remote Script y los schemas se instalan en la User Library desde acá
  // (ver scriptSources() en src/main/index.ts).
  extraResources: [
    {
      from: '../../remote-script/FrequencIA',
      to: 'remote-script/FrequencIA',
      filter: ['**/*', '!**/__pycache__/**', '!**/*.pyc', '!logs/**', '!frequencia.json'],
    },
    { from: '../../protocol/schemas/commands', to: 'protocol/schemas/commands' },
    // La sonda de Max for Live: la app la instala en la User Library junto al Remote Script.
    { from: '../../m4l/probe', to: 'm4l/probe', filter: ['*.amxd'] },
    {
      from: '../../audio-analysis',
      to: 'audio-analysis',
      filter: ['pyproject.toml', 'uv.lock', 'src/**/*', '!**/__pycache__/**'],
    },
  ],
  electronFuses: {
    // El servidor MCP corre con el ejecutable de la app y ELECTRON_RUN_AS_NODE=1.
    runAsNode: true,
    enableCookieEncryption: true,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: false,
    onlyLoadAppFromAsar: true,
  },
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    artifactName: '${productName}-Setup-${version}.${ext}',
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
  },
  mac: {
    target: [{ target: 'dmg', arch: ['arm64', 'x64'] }],
    category: 'public.app-category.music',
    artifactName: '${productName}-${version}-${arch}.${ext}',
    // Sin certificado: firma ad-hoc ("-"), que macOS exige para correr en Apple Silicon.
    identity: signed ? undefined : '-',
    hardenedRuntime: signed,
    notarize,
  },
  dmg: { artifactName: '${productName}-${version}-${arch}.${ext}' },
  publish: null,
};
