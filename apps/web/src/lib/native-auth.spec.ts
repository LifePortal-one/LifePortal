import { AuthCancelled, duringSignIn, inAppReturnPath, orphanedReturnPath, signInUnderway, wasCancelled } from './native-auth';

const answer = 'one.lifeportal.app://auth/google#code=abc';

// LP-510: a live update restarted the page under Google's sheet; the answer had nobody to go to.
describe('a sign-in sheet over the page', () => {
  it('finishes an answer nobody is waiting for, only where the sign-in was started', () => {
    expect(orphanedReturnPath(answer, 'secret')).toMatch(/^\/auth\/google\?at=\d+#code=abc$/);
    expect(orphanedReturnPath(answer, null)).toBeNull();
    expect(orphanedReturnPath('https://lifeportal.one/posts/abc', 'secret')).toBeNull();
    expect(orphanedReturnPath(undefined, 'secret')).toBeNull();
  });

  it('is underway while the sheet is open, and over when it fails or is closed', async () => {
    let close: (error: Error) => void = () => undefined;
    const sheet = duringSignIn(() => new Promise<void>((_, reject) => (close = reject)));
    expect(signInUnderway()).toBe(true);
    expect(orphanedReturnPath(answer, 'secret')).toBeNull();
    close(new AuthCancelled());
    await expect(sheet).rejects.toThrow('cancelled');
    expect(signInUnderway()).toBe(false);
  });

  it('stays underway after an answer, until the return page replaces this one', async () => {
    await duringSignIn(async () => undefined);
    expect(signInUnderway()).toBe(true);
  });

  it('makes every return a new page load, also from "Try again" on the return page', () => {
    expect(inAppReturnPath(answer).split('#')[0]).not.toBe('/auth/google');
  });

  it('tells a closed sheet from a failure', () => {
    expect(wasCancelled(new AuthCancelled())).toBe(true);
    expect(wasCancelled({ code: 'cancelled' })).toBe(true);
    expect(wasCancelled({ code: 'failed' })).toBe(false);
    expect(wasCancelled(new Error('offline'))).toBe(false);
  });
});
