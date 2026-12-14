import { nothingRestored, storeError } from './store-messages';

describe('store messages (LP-450)', () => {
  it('says a receipt in use belongs to another account, by store', () => {
    const apple = storeError({ code: '7', message: 'x' }, 'ios') as Error;
    expect(apple.message).toMatch(/this Apple ID belong to another LifePortal account/);
    const google = storeError({ code: '13' }, 'android') as Error;
    expect(google.message).toMatch(/this Google account/);
  });

  it('passes any other error on unchanged', () => {
    const other = { code: '10', message: 'network' };
    expect(storeError(other, 'ios')).toBe(other);
    expect(storeError(undefined, 'ios')).toBeUndefined();
  });

  it('says when a restore found nothing', () => {
    expect(nothingRestored({ entitlements: { active: {} }, activeSubscriptions: [] }, 'ios'))
      .toBe('No Plus subscription was found on this Apple ID.');
    expect(nothingRestored(undefined, 'android')).toMatch(/Google account/);
    expect(nothingRestored({ entitlements: { active: { plus: {} } } }, 'ios')).toBeUndefined();
    expect(nothingRestored({ activeSubscriptions: ['plus_yearly'] }, 'ios')).toBeUndefined();
  });
});
