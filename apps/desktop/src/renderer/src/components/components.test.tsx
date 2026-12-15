// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LiveStatus, Roles, TranscriptItem } from '../../../shared/ipc';
import { ChatView } from './ChatView';
import { McpSettings } from './McpSettings';
import { RoleModels } from './RoleModels';
import { SessionPanel } from './SessionPanel';
import { ToolCard } from './ToolCard';

afterEach(cleanup);

type ToolItem = Extract<TranscriptItem, { kind: 'tool' }>;

const tool = (patch: Partial<ToolItem>): ToolItem => ({
  kind: 'tool',
  id: 'c1',
  name: 'write_drum_pattern',
  input: { track_index: 0, style: 'house' },
  status: 'running',
  ...patch,
});

describe('ToolCard', () => {
  it('shows the action, its result summary, duration and hints when done', () => {
    render(
      <ToolCard
        item={tool({
          status: 'ok',
          durationMs: 483.4,
          output: {
            style: 'house',
            bars: 4,
            notes_added: 88,
            scene_index: 0,
            hints: ['Cargá un Drum Rack'],
          },
        })}
        trackColor="#FF3636"
      />,
    );
    expect(screen.getByRole('article', { name: 'Escribir batería: Hecho' })).toBeTruthy();
    expect(screen.getByText('house, 4 compases, 88 notas en la escena 1')).toBeTruthy();
    expect(screen.getByText('483 ms')).toBeTruthy();
    expect(screen.getByText('Cargá un Drum Rack')).toBeTruthy();
  });

  it('shows the error message of a failed action', () => {
    render(
      <ToolCard
        item={tool({
          status: 'error',
          error: { code: 'BAD_REQUEST', message: 'track 0, scene 0 already has a clip' },
        })}
        trackColor={null}
      />,
    );
    expect(screen.getByRole('article', { name: 'Escribir batería: Falló' })).toBeTruthy();
    expect(screen.getByText('track 0, scene 0 already has a clip')).toBeTruthy();
  });

  it('asks for approval and reports the decision', async () => {
    const onDecide = vi.fn();
    render(
      <ToolCard
        item={tool({ status: 'awaiting-approval', approvalId: 'a1' })}
        trackColor={null}
        onDecide={onDecide}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Rechazar' }));
    await userEvent.click(screen.getByRole('button', { name: 'Aprobar' }));
    expect(onDecide.mock.calls).toEqual([
      ['a1', false],
      ['a1', true],
    ]);
  });
});

const connected: LiveStatus = {
  connected: true,
  hello: { liveVersion: '12.4.1', scriptVersion: '0.1.0', capabilities: [] },
  error: null,
  session: {
    tempo: 124,
    timeSignature: { numerator: 4, denominator: 4 },
    isPlaying: false,
    tracks: [
      {
        index: 0,
        name: 'Drums',
        type: 'midi',
        color: '#FF3636',
        groupIndex: null,
        mute: false,
        solo: false,
        arm: false,
        devices: [{ name: 'Drum Rack', className: 'DrumGroupDevice' }],
      },
      {
        index: 1,
        name: 'Vox',
        type: 'audio',
        color: '#1AFF2F',
        groupIndex: null,
        mute: true,
        solo: false,
        arm: false,
        devices: [],
      },
    ],
    returnTracks: [],
    scenes: [],
    selectedTrack: { kind: 'track', index: 1 },
  },
};

describe('SessionPanel', () => {
  it('shows Live version, tempo, signature and tracks with their device or type', () => {
    render(<SessionPanel live={connected} onRetry={vi.fn()} onUndo={vi.fn()} />);
    expect(screen.getByText('Live 12.4.1')).toBeTruthy();
    expect(screen.getByText('124')).toBeTruthy();
    expect(screen.getByText('4/4')).toBeTruthy();
    expect(screen.getByText('Drum Rack')).toBeTruthy();
    expect(screen.getByText('Audio')).toBeTruthy();
    expect(screen.getByText('Vox').closest('li')?.getAttribute('aria-current')).toBe('true');
  });

  it('explains how to connect and retries', async () => {
    const onRetry = vi.fn();
    render(
      <SessionPanel
        live={{ connected: false, hello: null, session: null, error: 'connect ECONNREFUSED' }}
        onRetry={onRetry}
        onUndo={vi.fn()}
      />,
    );
    expect(screen.getByText('Live no está conectado')).toBeTruthy();
    expect(screen.getByText('connect ECONNREFUSED')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Reintentar' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it('undoes the last change', async () => {
    const onUndo = vi.fn();
    render(<SessionPanel live={connected} onRetry={vi.fn()} onUndo={onUndo} />);
    await userEvent.click(screen.getByRole('button', { name: 'Deshacer el último cambio' }));
    expect(onUndo).toHaveBeenCalledOnce();
  });
});

function chat(patch: Partial<Parameters<typeof ChatView>[0]> = {}) {
  const props = {
    transcript: [],
    busy: false,
    trackColors: [],
    planFirst: false,
    modelLabel: 'gpt-oss:20b',
    onSend: vi.fn(),
    onStop: vi.fn(),
    onDecide: vi.fn(),
    onTogglePlanFirst: vi.fn(),
    onOpenSettings: vi.fn(),
    ...patch,
  };
  render(<ChatView {...props} />);
  return props;
}

describe('ChatView', () => {
  it('sends with Enter, keeps Shift+Enter as a new line, and clears the box', async () => {
    const props = chat();
    const box = screen.getByLabelText('Pedido');
    await userEvent.type(box, 'subí el tempo{Shift>}{Enter}{/Shift}a 128{Enter}');
    expect(props.onSend).toHaveBeenCalledWith('subí el tempo\na 128');
    expect((box as HTMLTextAreaElement).value).toBe('');
  });

  it('offers suggestions on an empty conversation', async () => {
    const props = chat();
    await userEvent.click(screen.getByRole('button', { name: 'Creá un beat house de 4 compases' }));
    expect(props.onSend).toHaveBeenCalledWith('Creá un beat house de 4 compases');
  });

  it('shows Detener while busy and does not send', async () => {
    const props = chat({ busy: true, transcript: [{ kind: 'user', id: 'u', text: 'hola' }] });
    await userEvent.type(screen.getByLabelText('Pedido'), 'otra cosa{Enter}');
    expect(props.onSend).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Detener' }));
    expect(props.onStop).toHaveBeenCalledOnce();
  });

  it('collapses reasoning and labels it while streaming', () => {
    chat({ busy: true, transcript: [{ kind: 'reasoning', id: 'r', text: 'necesito un track' }] });
    expect(screen.getByText('Pensando…')).toBeTruthy();
  });

  it('toggles plan-first', async () => {
    const props = chat();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Planificar primero' }));
    expect(props.onTogglePlanFirst).toHaveBeenCalledWith(true);
  });
});

describe('McpSettings', () => {
  it('shows the Claude Code command and copies it through main', async () => {
    const invoke = vi.fn((channel: string) =>
      Promise.resolve({
        ok: true,
        value:
          channel === 'mcp:setup'
            ? { claudeCode: 'claude mcp add frequencia -- app.exe mcp.js', json: '{}' }
            : null,
      }),
    );
    vi.stubGlobal('frequencia', { invoke });
    render(<McpSettings />);
    expect(await screen.findByText('claude mcp add frequencia -- app.exe mcp.js')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Copiar comando' }));
    expect(invoke).toHaveBeenCalledWith('mcp:copy', 'claudeCode');
    expect(await screen.findByRole('button', { name: 'Comando copiado' })).toBeTruthy();
    vi.unstubAllGlobals();
  });
});

describe('RoleModels', () => {
  const none: Roles = { planner: null, executor: null, compactor: null };

  function stubModels() {
    const invoke = vi.fn((_channel: string, input: { provider: string }) =>
      Promise.resolve({
        ok: true,
        value: {
          provider: input.provider,
          models: [
            { modelId: 'm-1', label: 'Modelo 1', reasoning: ['low', 'high'], pricePerMTok: null },
          ],
          error: null,
        },
      }),
    );
    vi.stubGlobal('window', Object.assign(window, { frequencia: { invoke } }));
    return invoke;
  }

  it('shows every role as "Igual que el principal" when none is configured', () => {
    stubModels();
    render(<RoleModels roles={none} onChange={vi.fn()} />);
    for (const label of ['Planificar', 'Ejecutar', 'Compactar el historial']) {
      expect(screen.getByLabelText<HTMLSelectElement>(`${label}: proveedor`).value).toBe('');
      expect(screen.getByLabelText<HTMLSelectElement>(`${label}: modelo`).disabled).toBe(true);
    }
  });

  it('picks a provider for a role and clears it again', async () => {
    stubModels();
    const onChange = vi.fn();
    const { rerender } = render(<RoleModels roles={none} onChange={onChange} />);
    await userEvent.selectOptions(screen.getByLabelText('Ejecutar: proveedor'), 'groq');
    expect(onChange).toHaveBeenCalledWith({
      ...none,
      executor: { provider: 'groq', modelId: 'm-1', effort: null },
    });

    const set: Roles = { ...none, executor: { provider: 'groq', modelId: 'm-1', effort: null } };
    rerender(<RoleModels roles={set} onChange={onChange} />);
    await userEvent.selectOptions(screen.getByLabelText('Ejecutar: proveedor'), '');
    expect(onChange).toHaveBeenLastCalledWith(none);
  });
});
