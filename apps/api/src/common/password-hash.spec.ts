import * as bcryptjs from 'bcryptjs';
import { BCRYPT_ROUNDS, hashPassword, passwordMatches } from './password-hash';

/** LP-379: the native bcrypt and the JavaScript one it replaced read each other's hashes. */
describe('password hashes', () => {
  const password = 'ქართული-pass-1';

  it('accepts a password stored before, and can be rolled back', async () => {
    const before = await bcryptjs.hash(password, 4);
    expect(await passwordMatches(password, before)).toBe(true);
    expect(await passwordMatches(`${password}!`, before)).toBe(false);
    const now = await hashPassword(password);
    expect(now.startsWith(`$2b$${BCRYPT_ROUNDS}$`)).toBe(true);
    expect(await bcryptjs.compare(password, now)).toBe(true);
  });

  it('cuts at 72 bytes as before, so an old long password still signs in', async () => {
    const stored = await bcryptjs.hash('x'.repeat(80), 4);
    expect(await passwordMatches('x'.repeat(80), stored)).toBe(true);
    expect(await passwordMatches('x'.repeat(72), stored)).toBe(true);
    expect(await passwordMatches('x'.repeat(71), stored)).toBe(false);
  });

  it('answers no, never an error, for what is not a hash', async () => {
    for (const stored of ['', 'nonsense', '$2b$12$short']) expect(await passwordMatches(password, stored)).toBe(false);
  });

  it('leaves the server free while five people sign in', async () => {
    const stored = await hashPassword(password);
    let ticks = 0;
    const timer = setInterval(() => (ticks += 1), 10);
    await Promise.all([1, 2, 3, 4, 5].map(() => passwordMatches(password, stored)));
    clearInterval(timer);
    // On the main thread hardly a tick would come before they were all done.
    expect(ticks).toBeGreaterThan(5);
  });
});
