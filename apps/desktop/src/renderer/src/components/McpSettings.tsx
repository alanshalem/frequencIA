import { useEffect, useState } from 'react';

import type { McpSetup } from '../../../shared/ipc';
import { call } from '../api';
import { useT } from '../i18n';

type Format = keyof McpSetup;

export function McpSettings() {
  const t = useT();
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
        {t('mcp.title')}
      </h3>
      <p className="mb-3 text-sm text-muted">{t('mcp.intro')}</p>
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
          {copied === 'claudeCode' ? t('mcp.commandCopied') : t('mcp.copyCommand')}
        </button>
        <button
          type="button"
          aria-expanded={showJson}
          onClick={() => {
            setShowJson(!showJson);
          }}
          className="text-xs text-muted underline hover:text-paper"
        >
          {t('mcp.otherClient')}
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
            {copied === 'json' ? t('mcp.jsonCopied') : t('mcp.copyJson')}
          </button>
        </>
      )}
    </section>
  );
}
