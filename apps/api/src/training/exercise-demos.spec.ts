import { DemoUploadKeys } from './exercise-demos';
import { LiveWorkoutKeys } from './live-workout';

const config = { jwtSecret: 'test-secret' } as never;

describe('demo upload keys (LP-259)', () => {
  const keys = new DemoUploadKeys(config);
  const now = Date.UTC(2026, 11, 24, 20);
  const hours = (count: number) => now + count * 3_600_000;

  it('names its person for 12 hours', () => {
    const key = keys.issue('a'.repeat(24), now);
    expect(keys.read(key, hours(11.9))).toBe('a'.repeat(24));
    expect(keys.read(key, hours(12))).toBeNull();
  });

  it('refuses a changed key, another server’s, and the lock screen’s', () => {
    const key = keys.issue('a'.repeat(24), now);
    expect(keys.read(key.replace('aaaa', 'bbbb'), now)).toBeNull();
    expect(new DemoUploadKeys({ jwtSecret: 'other' } as never).read(key, now)).toBeNull();
    expect(keys.read(new LiveWorkoutKeys(config).issue('a'.repeat(24), 'b'.repeat(24), now), now)).toBeNull();
    expect(keys.read(undefined, now)).toBeNull();
  });
});
