import { FakeAbletonGateway } from '@frequencia/core/testing';
import { describe, expect, it } from 'vitest';

describe('FakeAbletonGateway.getSessionAudit', () => {
  it('derives tracks, returns and master from the fake set', async () => {
    const gateway = new FakeAbletonGateway({
      tracks: [
        { name: 'Kick', type: 'audio', devices: ['Utility'] },
        { name: 'Bus', type: 'group' },
      ],
    });
    await gateway.createReturnTrack({ name: 'Verb' });
    await gateway.createAudioClip(0, '/samples/Break 120.wav', { sceneIndex: 1 });

    const audit = await gateway.getSessionAudit();

    expect(audit.tracks.map((t) => [t.kind, t.name, t.isGroup])).toEqual([
      ['track', 'Kick', false],
      ['track', 'Bus', true],
    ]);
    expect(audit.tracks[0]?.devices[0]).toMatchObject({
      name: 'Utility',
      isOn: true,
      latencyInSamples: null,
    });
    expect(audit.tracks[0]?.sessionClips.map((c) => c.sceneIndex)).toEqual([1]);
    expect(audit.tracks[0]?.sends[0]?.returnName).toBe('Verb');
    expect(audit.returns.map((r) => r.name)).toEqual(['Verb']);
    expect(audit.master).toMatchObject({ kind: 'master', name: 'Master', mute: null });
  });

  it('returns a configured audit as is and records the call', async () => {
    const gateway = new FakeAbletonGateway();
    const base = await gateway.getSessionAudit();
    gateway.audit = { ...base, master: { ...base.master, name: 'Custom' } };

    expect((await gateway.getSessionAudit()).master.name).toBe('Custom');
    expect(gateway.calls).toContain('getSessionAudit');
  });

  it('can be forced to fail like any other read', async () => {
    const gateway = new FakeAbletonGateway();
    gateway.failNext('getSessionAudit', 'UNSUPPORTED', 'nope');
    await expect(gateway.getSessionAudit()).rejects.toMatchObject({ code: 'UNSUPPORTED' });
  });
});
