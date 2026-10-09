import { useEffect, useState } from 'react';

import type { McpSetup } from '../../../shared/ipc';
import { call } from '../api';

type Format = keyof McpSetup;

export function McpSettings() {
  const [setup, setSetup] = useState<McpSetup | null>(null);
  const [copied, setCopied] = useState<Format | null>(null);
  const [showJson, setShowJson] = useState(false);

  useEffect(() => {
    void call('mcp:setup').then(setSetup);
  }, []);

  if (setup === null) return null;

  const copy = (format: Format): void => {
    void call('mcp:copy', format).then(() => {
      setCopied(format);
    });
  };

  return (
    <section aria-labelledby="mcp-title" className="mt-6 border-t border-line pt-4">
      <h3 id="mcp-title" className="mb-1 font-condensed font-semibold">
        Usar desde Claude Code
      </h3>
      <p className="mb-3 text-sm text-muted">
        Claude Code puede manejar Live con las mismas herramientas, usando tu propia cuenta. Corré
        este comando una vez en una terminal:
      </p>
      <pre className="overflow-x-auto rounded-[3px] border border-line bg-graphite p-3 font-mono text-xs whitespace-pre-wrap break-all">
        {setup.claudeCode}
      </pre>
      <div className="mt-2 flex items-center gap-3">
        <button
          type="button"
          onClick={() => {
            copy('claudeCode');
          }}
          className="rounded-[3px] border border-line px-3 py-1 text-sm hover:bg-raised"
        >
          {copied === 'claudeCode' ? 'Comando copiado' : 'Copiar comando'}
        </button>
        <button
          type="button"
          aria-expanded={showJson}
          onClick={() => {
            setShowJson(!showJson);
          }}
          className="text-xs text-muted underline hover:text-paper"
        >
          Otro cliente MCP (JSON)
        </button>
      </div>
      {showJson && (
        <>
          <pre className="mt-3 overflow-x-auto rounded-[3px] border border-line bg-graphite p-3 font-mono text-xs">
            {setup.json}
          </pre>
          <button
            type="button"
            onClick={() => {
              copy('json');
            }}
            className="mt-2 rounded-[3px] border border-line px-3 py-1 text-sm hover:bg-raised"
          >
            {copied === 'json' ? 'JSON copiado' : 'Copiar JSON'}
          </button>
        </>
      )}
    </section>
  );
}
