import { AddressLimit } from './address-limit';

describe('AddressLimit', () => {
  it('counts each address on its own and starts again in the next window', () => {
    const limit = new AddressLimit(2, 1000);
    expect([limit.allow('a', 0), limit.allow('a', 1), limit.allow('a', 2)]).toEqual([true, true, false]);
    expect(limit.allow('b', 3)).toBe(true);
    expect(limit.allow('a', 1000)).toBe(true);
  });

  it('lets a request without an address through', () => {
    const limit = new AddressLimit(0);
    expect(limit.allow(undefined)).toBe(true);
  });
});
