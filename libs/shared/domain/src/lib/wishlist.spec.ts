import {
  audienceAllows,
  effectiveWishAudience,
  firstLink,
  parsePriceCents,
  readWishLink,
  reservationHolds,
  reservationProblem,
  summariseWishes,
  trustedToday,
  wishState,
} from './wishlist';

describe('wishlist reservations', () => {
  it('holds an anonymous reservation through the end of its day, then lapses', () => {
    const reservation = { userId: 'a', mode: 'anonymous' as const, giftBy: '2026-12-24' };
    expect(reservationHolds(reservation, '2026-12-23')).toBe(true);
    expect(reservationHolds(reservation, '2026-12-24')).toBe(true);
    expect(reservationHolds(reservation, '2026-12-25')).toBe(false);
    expect(wishState({ reservation }, '2026-12-25')).toBe('open');
  });

  it('keeps a given gift given, whatever the date', () => {
    const reservation = { userId: 'a', mode: 'anonymous' as const, giftBy: '2026-12-24', giftedAt: '2026-12-24' };
    expect(wishState({ reservation }, '2027-01-10')).toBe('gifted');
  });

  it('holds a visible reservation without a date until it is released', () => {
    expect(wishState({ reservation: { userId: 'a', mode: 'visible' } }, '2030-01-01')).toBe('reserved');
  });

  it('counts a wish the wisher received as gifted, reserved or not', () => {
    expect(wishState({ receivedAt: '2026-12-01' }, '2026-12-02')).toBe('gifted');
  });

  it('asks an anonymous reservation for a day, today or later and within a year', () => {
    expect(reservationProblem('anonymous', undefined, '2026-12-15')).toMatch(/day/);
    expect(reservationProblem('visible', undefined, '2026-12-15')).toBeNull();
    expect(reservationProblem('visible', '2026-12-14', '2026-12-15')).toMatch(/later/);
    expect(reservationProblem('anonymous', '2026-12-15', '2026-12-15')).toBeNull();
    expect(reservationProblem('anonymous', '2028-12-15', '2026-12-15')).toMatch(/year/);
  });

  it("takes the browser's day only within a day of the server's", () => {
    expect(trustedToday('2026-12-16', '2026-12-15')).toBe('2026-12-16');
    expect(trustedToday('2026-12-20', '2026-12-15')).toBe('2026-12-15');
    expect(trustedToday(undefined, '2026-12-15')).toBe('2026-12-15');
  });
});

describe('wishlist audiences', () => {
  it("lets a wish's own audience win over the list's, and defaults to private", () => {
    expect(effectiveWishAudience('public', 'private')).toBe('public');
    expect(effectiveWishAudience(undefined, 'friends')).toBe('friends');
    expect(effectiveWishAudience(undefined, undefined)).toBe('private');
  });

  it('shows friends wishes only to friends, and private ones to nobody else', () => {
    expect(audienceAllows('friends', true)).toBe(true);
    expect(audienceAllows('friends', false)).toBe(false);
    expect(audienceAllows('public', false)).toBe(true);
    expect(audienceAllows('private', true)).toBe(false);
  });
});

describe('wishlist summary', () => {
  it('counts each state and adds up the open wishes in the display currency', () => {
    const fx = { displayCurrency: 'GEL' as const, rates: { USD_GEL: 2.7 } };
    const summary = summariseWishes(
      [
        { priceCents: 10000, currency: 'USD' },
        { priceCents: 5000, currency: 'GEL' },
        { currency: 'GEL', reservation: { userId: 'a', mode: 'visible' } },
        { priceCents: 100, currency: 'GEL', receivedAt: '2026-12-01' },
      ],
      '2026-12-15',
      fx,
    );
    expect(summary).toMatchObject({ openCount: 2, reservedCount: 1, giftedCount: 1, currency: 'GEL' });
    expect(summary.openValueCents).toBe(27000 + 5000);
  });
});

describe('reading a shop link', () => {
  it('reads Open Graph title, shop and price', () => {
    const html = `<html><head><title>ignored</title>
      <meta property="og:title" content="Trail running shoes &amp; socks">
      <meta property="og:site_name" content="Example Shop">
      <meta property="product:price:amount" content="129.90">
      <meta property="product:price:currency" content="eur"></head></html>`;
    expect(readWishLink(html, 'https://shop.example/p/1')).toEqual({
      url: 'https://shop.example/p/1',
      title: 'Trail running shoes & socks',
      siteName: 'Example Shop',
      priceCents: 12990,
      currency: 'EUR',
    });
  });

  it('falls back to a schema.org Product and then the title tag', () => {
    const html = `<title>Kettle | Shop</title><script type="application/ld+json">
      {"@context":"https://schema.org","@graph":[{"@type":"Product","name":"Glass kettle","offers":{"price":"89","priceCurrency":"GEL"}}]}
    </script>`;
    expect(readWishLink(html, 'https://x.test/')).toMatchObject({ title: 'Glass kettle', priceCents: 8900, currency: 'GEL' });
    expect(readWishLink('<title> A  book </title>', 'https://x.test/')).toEqual({ url: 'https://x.test/', title: 'A book' });
  });

  it('drops a price in a currency the app does not support', () => {
    const html = '<meta property="og:price:amount" content="10"><meta property="og:price:currency" content="GBP">';
    expect(readWishLink(html, 'https://x.test/').priceCents).toBeUndefined();
  });

  it('reads prices written the European and the English way', () => {
    expect(parsePriceCents('1,299.00')).toBe(129900);
    expect(parsePriceCents('1.299,50')).toBe(129950);
    expect(parsePriceCents('49')).toBe(4900);
    expect(parsePriceCents('free')).toBeUndefined();
  });

  it('finds the link in shared text', () => {
    expect(firstLink('Look at this! https://shop.example/item?id=3.')).toBe('https://shop.example/item?id=3');
    expect(firstLink('no link here')).toBeUndefined();
    expect(firstLink('javascript:alert(1)')).toBeUndefined();
  });
});
