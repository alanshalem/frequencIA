import { describe, expect, it } from 'vitest';

import { buildMixReport } from './report.js';
import { renderMixReportMarkdown } from './report-markdown.js';
import { sampleAnalysis } from '../testing/fake-audio.js';

const analysis = (metrics: object) => {
  const base = sampleAnalysis();
  return { ...base, metrics: { ...base.metrics, ...metrics } };
};

describe('renderMixReportMarkdown', () => {
  it('renders a clean report with a no-findings line, LF only', () => {
    const markdown = renderMixReportMarkdown(
      buildMixReport({ setName: 'Song', generatedAt: '2026-01-02T03:04:05.000Z' }),
    );
    expect(markdown).toContain('# Technical mix report');
    expect(markdown).toContain('Song');
    expect(markdown).toContain('2026-01-02T03:04:05.000Z');
    expect(markdown).toContain('No findings');
    expect(markdown).not.toContain('\r');
  });

  it('groups findings by severity with where, evidence and what to check', () => {
    const markdown = renderMixReportMarkdown(
      buildMixReport({
        analyses: [
          {
            file: 'C:/x/mix.wav',
            analysis: analysis({ clipped_samples: 2, mono_compatibility: 4 }),
          },
        ],
      }),
    );
    expect(markdown.indexOf('## Errors (1)')).toBeGreaterThan(-1);
    expect(markdown.indexOf('## Warnings (1)')).toBeGreaterThan(markdown.indexOf('## Errors (1)'));
    expect(markdown).not.toContain('## Info');
    expect(markdown).toContain('**clipping** · `C:/x/mix.wav`');
    expect(markdown).toContain('2 clipped samples');
    expect(markdown).toContain('Check:');
  });

  it('lists notes and the changes since the previous report', () => {
    const previous = buildMixReport({
      analyses: [
        { file: 'f.wav', analysis: analysis({ clipped_samples: 1, stereo_correlation: 0.1 }) },
      ],
    });
    const markdown = renderMixReportMarkdown(
      buildMixReport(
        {
          analyses: [
            { file: 'f.wav', analysis: analysis({ clipped_samples: 9, lr_balance_db: 3 }) },
          ],
          notes: ['audit unavailable: Live is not connected'],
        },
        previous,
      ),
    );
    expect(markdown).toContain('## Notes');
    expect(markdown).toContain('audit unavailable: Live is not connected');
    expect(markdown).toContain('## Changes since the previous report');
    expect(markdown).toContain('New (1)');
    expect(markdown).toContain('Resolved (1)');
    expect(markdown).toContain('Worsened (1)');
    expect(markdown).toContain('1 clipped sample');
    expect(markdown).toContain('9 clipped samples');
  });

  it('includes null test results', () => {
    const markdown = renderMixReportMarkdown(
      buildMixReport({
        nullTests: [
          {
            ok: true,
            file_a: 'a.wav',
            file_b: 'b.wav',
            offset_samples: 0,
            sample_rate_a: 44100,
            sample_rate_b: 44100,
            sample_rate_differs: false,
            length_a_samples: 1,
            length_b_samples: 1,
            length_differs: false,
            channels_differ: false,
            compared_samples: 1,
            gain_db: 0,
            residual_dbfs: -61.5,
            residual_peak_dbfs: -60,
          },
        ],
      }),
    );
    expect(markdown).toContain('## Null tests');
    expect(markdown).toContain('`a.wav` vs `b.wav`');
    expect(markdown).toContain('-61.5 dBFS');
  });
});
