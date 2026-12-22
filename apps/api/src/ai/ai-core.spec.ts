import { checkAiSettings, defaultAiSettings, describeChange, modelSuccessorUpdates } from './ai-core';

/** LP-336: Plus and the trial read meal photos with no monthly or daily limit; Free keeps its three. */
describe('AI settings: photo allowances with no limit (LP-336)', () => {
  it('starts Plus and the trial with no limit, Free with 3, and the hidden guard at 10 an hour', () => {
    const settings = defaultAiSettings();
    expect(settings.tiers.plus).toMatchObject({ photosPerMonth: null, photosPerDay: null });
    expect(settings.tiers.trial).toMatchObject({ photosPerMonth: null, photosPerDay: null });
    expect(settings.tiers.free).toMatchObject({ photosPerMonth: 3, photosPerDay: 3 });
    expect(settings.photosPerHour).toBe(10);
    expect(settings.tiers.plus.photosHiddenPerDay).toBe(100);
  });

  it('gives the free week a quarter of Plus’s month, half its daily stop, and Plus’s daily and hourly rates', () => {
    const { tiers, photosPerHour } = defaultAiSettings();
    expect(tiers.trial).toMatchObject({ creditsPerMonth: 100, assistantReserveCredits: 75, budgetMicros: 250_000, photosHiddenPerDay: 50 });
    expect(tiers.plus).toMatchObject({ creditsPerMonth: 400, assistantReserveCredits: 300, budgetMicros: 1_000_000, photosHiddenPerDay: 100 });
    expect(tiers.trial).toMatchObject({ chatMessagesPerDay: tiers.plus.chatMessagesPerDay, followUpsPerDay: tiers.plus.followUpsPerDay, photosPerMonth: null, photosPerDay: null });
    // Free's stop never matters: it is capped at 3 photos a day.
    expect(tiers.free.photosHiddenPerDay).toBeGreaterThan(tiers.free.photosPerDay ?? 0);
    expect(photosPerHour).toBe(10);
  });

  it('gives Plus an assistant reserve of 300 credits, the free week 75, Free 20', () => {
    const settings = defaultAiSettings();
    expect(settings.tiers.plus.assistantReserveCredits).toBe(300);
    expect(settings.tiers.trial.assistantReserveCredits).toBe(75);
    expect(settings.tiers.free.assistantReserveCredits).toBe(20);
  });

  it('checks each tier’s hidden daily stop from 1 to 10,000; an older page gets its global value or the default', () => {
    const withStop = (stop: number | undefined) => {
      const input = defaultAiSettings();
      (input.tiers.trial as { photosHiddenPerDay?: number }).photosHiddenPerDay = stop;
      return input;
    };
    expect(checkAiSettings(withStop(10_000)).tiers.trial.photosHiddenPerDay).toBe(10_000);
    expect(() => checkAiSettings(withStop(0))).toThrow('trial.photosHiddenPerDay');
    expect(() => checkAiSettings(withStop(10_001))).toThrow('trial.photosHiddenPerDay');
    expect(checkAiSettings(withStop(undefined)).tiers.trial.photosHiddenPerDay).toBe(50);
    expect(checkAiSettings({ ...withStop(undefined), photosHiddenPerDay: 80 } as never).tiers.trial.photosHiddenPerDay).toBe(80);
    const before = defaultAiSettings();
    expect(describeChange(before, withStop(40))).toContain('trial.photosHiddenPerDay: 50 → 40');
  });

  it('accepts null as no limit and keeps 0 as none; anything else must be a whole number', () => {
    const input = defaultAiSettings();
    input.tiers.free.photosPerDay = 0;
    const checked = checkAiSettings(input);
    expect(checked.tiers.plus.photosPerMonth).toBeNull();
    expect(checked.tiers.free.photosPerDay).toBe(0);
    const bad = defaultAiSettings();
    (bad.tiers.plus as { photosPerMonth: unknown }).photosPerMonth = 'lots';
    expect(() => checkAiSettings(bad)).toThrow('plus.photosPerMonth');
    (bad.tiers.plus as { photosPerMonth: unknown }).photosPerMonth = undefined;
    expect(() => checkAiSettings(bad)).toThrow('plus.photosPerMonth');
  });

  it('checks the hourly guard, and gives an older page that does not send it the default', () => {
    const input = defaultAiSettings();
    expect(checkAiSettings({ ...input, photosPerHour: 25 }).photosPerHour).toBe(25);
    expect(() => checkAiSettings({ ...input, photosPerHour: 0 })).toThrow('photosPerHour');
    const { photosPerHour: _omitted, ...older } = input;
    expect(checkAiSettings(older as typeof input).photosPerHour).toBe(10);
  });

  it('writes "no limit" in the history, and the hourly guard when it changes', () => {
    const before = defaultAiSettings();
    const after = structuredClone(before);
    after.tiers.plus.photosPerMonth = 300;
    after.tiers.free.photosPerDay = null;
    after.photosPerHour = 12;
    const summary = describeChange(before, after);
    expect(summary).toContain('plus.photosPerMonth: no limit → 300');
    expect(summary).toContain('free.photosPerDay: 3 → no limit');
    expect(summary).toContain('photosPerHour: 10 → 12');
  });
});

describe('LP-492: saved models move to their 5.6 successors', () => {
  it('moves Sonnet 5.5 and Opus 5.5 in any field and tier, and leaves the rest', () => {
    expect(
      modelSuccessorUpdates({
        plus: { photoModel: 'claude-sonnet-5-5', photoFallbackModel: 'claude-haiku-5-5', chatModel: 'claude-haiku-5-5', chatFallbackModel: 'claude-opus-5-5' },
        free: { photoModel: 'gpt-6-luna', chatModel: 'claude-sonnet-5-6' },
      }),
    ).toEqual({ 'value.tiers.plus.photoModel': 'claude-sonnet-5-6', 'value.tiers.plus.chatFallbackModel': 'claude-opus-5-6' });
    expect(defaultAiSettings().tiers.plus.photoModel).toBe('claude-sonnet-5-6');
  });
});
