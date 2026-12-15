import type { Finding, MixReport, Severity } from './report.js';

const SECTIONS: readonly [Severity, string][] = [
  ['error', 'Errors'],
  ['warning', 'Warnings'],
  ['info', 'Info'],
];

function where(finding: Finding): string {
  const parts = [
    finding.where.track === undefined ? undefined : `track ${finding.where.track}`,
    finding.where.device === undefined ? undefined : `device ${finding.where.device}`,
    finding.where.file === undefined ? undefined : `\`${finding.where.file}\``,
  ].filter((part): part is string => part !== undefined);
  return parts.length === 0 ? 'session' : parts.join(' · ');
}

function line(finding: Finding): string {
  return `- **${finding.area}** · ${where(finding)}: ${finding.evidence}.\n  Check: ${finding.check}`;
}

function brief(finding: Finding): string {
  return `- [${finding.severity}] **${finding.area}** · ${where(finding)}: ${finding.evidence}`;
}

/** Informe legible, con saltos de línea LF. */
export function renderMixReportMarkdown(report: MixReport): string {
  const out: string[] = ['# Technical mix report', ''];
  out.push(`- Set: ${report.setName ?? '(unnamed)'}`);
  out.push(`- Generated: ${report.generatedAt}`);
  out.push(`- Session audit: ${report.sources.audit ? 'yes' : 'no'}`);
  out.push(
    `- Files: ${report.sources.files.length === 0 ? 'none' : report.sources.files.map((f) => `\`${f}\``).join(', ')}`,
  );
  out.push(
    `- Findings: ${String(report.counts.error)} errors, ${String(report.counts.warning)} warnings, ${String(report.counts.info)} info`,
  );
  out.push('');
  if (report.notes.length > 0) {
    out.push('## Notes', '', ...report.notes.map((note) => `- ${note}`), '');
  }
  if (report.findings.length === 0) {
    out.push('No findings: nothing the rules check was out of range.', '');
  }
  for (const [severity, title] of SECTIONS) {
    const list = report.findings.filter((finding) => finding.severity === severity);
    if (list.length === 0) continue;
    out.push(`## ${title} (${String(list.length)})`, '', ...list.map(line), '');
  }
  if (report.nullTests.length > 0) {
    out.push('## Null tests', '');
    for (const test of report.nullTests) {
      const residual =
        test.residual_dbfs === null ? 'not comparable' : `${String(test.residual_dbfs)} dBFS`;
      out.push(`- \`${test.file_a}\` vs \`${test.file_b}\`: residual ${residual}`);
    }
    out.push('');
  }
  if (report.changes !== undefined) {
    const { new: added, resolved, worsened } = report.changes;
    out.push('## Changes since the previous report', '');
    out.push(`### New (${String(added.length)})`, '', ...added.map(brief), '');
    out.push(`### Resolved (${String(resolved.length)})`, '', ...resolved.map(brief), '');
    out.push(
      `### Worsened (${String(worsened.length)})`,
      '',
      ...worsened.map(
        ({ before, after }) =>
          `- **${after.area}** · ${where(after)}: before: ${before.evidence}; now: ${after.evidence}`,
      ),
      '',
    );
  }
  return `${out.join('\n').trimEnd()}\n`;
}
