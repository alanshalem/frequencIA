import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'electron-vite';

export default defineConfig({
  main: {
    // Se bundlea todo (los paquetes del workspace son fuente TS): sin dependencias externas
    // que resolver en runtime, el empaquetado de la Fase 7 no depende de los symlinks de pnpm.
    build: { externalizeDeps: false },
  },
  preload: {
    // Con sandbox: true el preload tiene que ser CommonJS y autocontenido.
    build: {
      externalizeDeps: false,
      rollupOptions: { output: { format: 'cjs', entryFileNames: '[name].cjs' } },
    },
  },
  renderer: {
    plugins: [react(), tailwindcss()],
  },
});
