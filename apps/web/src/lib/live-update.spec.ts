import { applyNowAllowed, builtInIsNewer, wantsBundle, type BundleManifest } from './live-update';

const latest: BundleManifest = { id: '202612021530-abc1234', url: '/app-bundles/202612021530-abc1234.zip', sha256: 'a'.repeat(64), minNativeBuild: 3 };
const state = { running: '202612011200-0000000', current: null, next: null, nativeBuild: 5 };

describe('wantsBundle (LP-130)', () => {
  it('fetches a newer bundle this native build can run', () => {
    expect(wantsBundle(latest, state)).toBe(true);
  });
  it('skips the bundle already running, current or waiting for the next start', () => {
    expect(wantsBundle(latest, { ...state, running: latest.id })).toBe(false);
    expect(wantsBundle(latest, { ...state, current: latest.id })).toBe(false);
    expect(wantsBundle(latest, { ...state, next: latest.id })).toBe(false);
  });
  it('waits for the store update when the bundle needs a newer native build', () => {
    expect(wantsBundle(latest, { ...state, nativeBuild: 2 })).toBe(false);
    expect(wantsBundle(latest, { ...state, nativeBuild: Number('x') })).toBe(false);
  });
  it('never goes back to an older bundle than the one running', () => {
    expect(wantsBundle(latest, { ...state, running: '202612031200-1111111' })).toBe(false);
  });
  it('ignores a manifest without a proper hash', () => {
    expect(wantsBundle({ ...latest, sha256: 'nope' }, state)).toBe(false);
    expect(wantsBundle(null, state)).toBe(false);
  });
});

describe('builtInIsNewer', () => {
  it('prefers the copy that came with a newer app build over an older download', () => {
    expect(builtInIsNewer('202612030605-9b31ccf', '202612030455-25d4332')).toBe(true);
    expect(builtInIsNewer('202612030455-25d4332', '202612030605-9b31ccf')).toBe(false);
    expect(builtInIsNewer('202612030605-9b31ccf', '202612030605-9b31ccf')).toBe(false);
  });

  it('does nothing when either id is unknown', () => {
    expect(builtInIsNewer(undefined, '202612030455-25d4332')).toBe(false);
    expect(builtInIsNewer('202612030605-9b31ccf', null)).toBe(false);
    expect(builtInIsNewer('local', '202612030455-25d4332')).toBe(false);
  });
});

// LP-315: a fresh install signed up on its store release's old screens until it had been away 30 minutes.
describe('applyNowAllowed', () => {
  it('applies a new copy at once on a sign-in screen', () => {
    expect(applyNowAllowed({ signedIn: false, path: '/login', typing: false, signingIn: false })).toBe(true);
  });
  it('waits while someone is signed in, typing, or in a sign-in hand-off', () => {
    expect(applyNowAllowed({ signedIn: true, path: '/', typing: false, signingIn: false })).toBe(false);
    expect(applyNowAllowed({ signedIn: false, path: '/login', typing: true, signingIn: false })).toBe(false);
    expect(applyNowAllowed({ signedIn: false, path: '/auth/google', typing: false, signingIn: false })).toBe(false);
  });
  it('waits while the Google or Apple sheet is open over the sign-in page (LP-510)', () => {
    expect(applyNowAllowed({ signedIn: false, path: '/login', typing: false, signingIn: true })).toBe(false);
  });
});
