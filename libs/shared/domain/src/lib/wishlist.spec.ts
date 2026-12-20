import {
  audienceAllows,
  canLetGo,
  effectiveWishAudience,
  lapsesOf,
  letGoUntil,
  onlyVisibleFor,
  reservationHolders,
  revealedAsGiven,
  wishReminderFor,
  firstLink,
  parsePriceCents,
  readWishLink,
  titleFromLink,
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

describe('LP-468: a giver cannot vanish at the last moment', () => {
  const anonymous = { userId: 'a', mode: 'anonymous' as const, giftBy: '2026-12-30' };

  it('lets a dated reservation go until two days before its day, and never after', () => {
    expect(letGoUntil('2026-12-30')).toBe('2026-12-28');
    expect(canLetGo(anonymous, '2026-12-28')).toBe(true);
    expect(canLetGo(anonymous, '2026-12-29')).toBe(false);
    expect(canLetGo(anonymous, '2026-12-30')).toBe(false);
    expect(canLetGo({ ...anonymous, giftedAt: '2026-12-20' }, '2026-12-20')).toBe(false);
    expect(canLetGo({ userId: 'a', mode: 'visible' }, '2030-01-01')).toBe(true);
  });

  it('records who let the day pass: the current reservation and the ones before it', () => {
    expect(lapsesOf({ reservation: anonymous }, '2026-12-30')).toEqual([]);
    expect(lapsesOf({ reservation: anonymous, lapses: [{ userIds: ['b'], giftBy: '2026-11-01' }] }, '2026-12-31')).toEqual([
      { userIds: ['a'], giftBy: '2026-12-30' },
      { userIds: ['b'], giftBy: '2026-11-01' },
    ]);
    expect(lapsesOf({ reservation: { ...anonymous, giftedAt: '2026-12-30' } }, '2027-01-02')).toEqual([]);
  });

  it('names every member of a group that let its day pass', () => {
    const group = { ...anonymous, group: { members: [{ userId: 'a' }, { userId: 'c' }] } };
    expect(reservationHolders(group)).toEqual(['a', 'c']);
    expect(lapsesOf({ reservation: group }, '2026-12-31')[0].userIds).toEqual(['a', 'c']);
  });

  it('shows a hidden giver who gave it only once the day is over or the wish is received', () => {
    const given = { ...anonymous, giftedAt: '2026-12-20' };
    expect(revealedAsGiven({ reservation: given }, '2026-12-30')).toBe(false);
    expect(revealedAsGiven({ reservation: given }, '2026-12-31')).toBe(true);
    expect(revealedAsGiven({ reservation: given, receivedAt: '2026-12-21' }, '2026-12-21')).toBe(true);
    expect(revealedAsGiven({ reservation: anonymous }, '2027-01-01')).toBe(false);
  });

  it('keeps someone who let a dated reservation go, or lapse, to reserving in their own name', () => {
    expect(onlyVisibleFor({ letGo: ['a'] }, 'a', '2026-12-01')).toBe(true);
    expect(onlyVisibleFor({ reservation: anonymous }, 'a', '2026-12-31')).toBe(true);
    expect(onlyVisibleFor({ reservation: anonymous }, 'b', '2026-12-31')).toBe(false);
    expect(reservationProblem('anonymous', '2027-01-10', '2026-12-31', true)).toMatch(/only in your name/);
    expect(reservationProblem('visible', '2027-01-10', '2026-12-31', true)).toMatch(/without a date/);
    expect(reservationProblem('visible', undefined, '2026-12-31', true)).toBeNull();
  });

  it('reminds on the last day to let go, on the day, and the day after a missed day', () => {
    expect(wishReminderFor('2026-12-30', '2026-12-28')).toBe('letGo');
    expect(wishReminderFor('2026-12-30', '2026-12-29')).toBeNull();
    expect(wishReminderFor('2026-12-30', '2026-12-30')).toBe('today');
    expect(wishReminderFor('2026-12-30', '2026-12-31')).toBe('lapsed');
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

  it('LP-468: finds the picture, made absolute against the page', () => {
    expect(readWishLink('<meta property="og:image" content="/img/kettle.jpg">', 'https://shop.example/p/1').imageUrl).toBe('https://shop.example/img/kettle.jpg');
    const ld = '<script type="application/ld+json">{"@type":"Product","name":"Mug","image":["https://cdn.example/mug.png"]}</script>';
    expect(readWishLink(ld, 'https://x.test/').imageUrl).toBe('https://cdn.example/mug.png');
    expect(readWishLink('<meta property="og:image" content="javascript:alert(1)">', 'https://x.test/').imageUrl).toBeUndefined();
  });

  it('LP-479: reads Zoommer, Alta, eBay and Amazon pages the way they are written', () => {
    // Zoommer: Open Graph and product: tags, an empty sale price.
    const zoommer = `<title>საუკეთესო ფასი │ Apple AirPods Pro 3 White ყურსასმენი</title>
      <meta property="og:title" content="Apple AirPods Pro 3 MFHP4 White"/>
      <meta property="og:image" content="https://s3.zoommer.ge/site/a_Thumb.jpeg"/>
      <meta property="product:price:amount" content="629.00"/><meta property="product:price:currency" content="GEL"/>
      <meta property="product:sale_price:amount" content=""/><meta property="product:sale_price:currency" content="GEL"/>`;
    expect(readWishLink(zoommer, 'https://zoommer.ge/p')).toEqual({
      url: 'https://zoommer.ge/p',
      title: 'Apple AirPods Pro 3 MFHP4 White',
      imageUrl: 'https://s3.zoommer.ge/site/a_Thumb.jpeg',
      priceCents: 62900,
      currency: 'GEL',
    });
    expect(readWishLink(zoommer.replace('sale_price:amount" content=""', 'sale_price:amount" content="579.00"'), 'https://zoommer.ge/p').priceCents).toBe(57900);
    // Alta: a sales-talk og:title, the Product's name, a numeric price and ImageObjects.
    const alta = `<meta property="og:title" content="AirPods Pro 3 - Buy at the Best Price in Georgia"/>
      <meta property="og:image" content="https://imgstore.alta.ge/images/b_Thumb.jpeg"/><meta property="og:site_name" content="Alta.ge"/>
      <script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Apple AirPods Pro 3",
      "image":[{"@type":"ImageObject","url":"https://imgstore.alta.ge/images/a_Thumb.png"}],
      "offers":{"@type":"Offer","price":699,"priceCurrency":"GEL"}}</script>`;
    expect(readWishLink(alta, 'https://alta.ge/p')).toEqual({
      url: 'https://alta.ge/p',
      title: 'Apple AirPods Pro 3',
      imageUrl: 'https://imgstore.alta.ge/images/b_Thumb.jpeg',
      siteName: 'Alta.ge',
      priceCents: 69900,
      currency: 'GEL',
    });
    // eBay-style microdata on ordinary elements.
    const ebay = `<h1 itemprop="name">Kettle</h1><span itemprop="price" content="45.50">US $45.50</span>
      <meta itemprop="priceCurrency" content="USD"><img itemprop="image" src="https://i.ebayimg.com/k.jpg">`;
    expect(readWishLink(ebay, 'https://www.ebay.com/itm/1')).toMatchObject({ priceCents: 4550, currency: 'USD', imageUrl: 'https://i.ebayimg.com/k.jpg' });
    // Amazon: its own ids, and a price known only by its sign.
    const amazon = `<title>Amazon.com: Apple AirPods Pro</title><span id="productTitle" class="a-size-large">  Apple AirPods Pro 3 Wireless Earbuds  </span>
      <span class="a-price"><span class="a-offscreen">$249.00</span></span>
      <img id="landingImage" src="https://m.media-amazon.com/s.jpg" data-old-hires="https://m.media-amazon.com/l.jpg">`;
    expect(readWishLink(amazon, 'https://www.amazon.com/dp/B0')).toEqual({
      url: 'https://www.amazon.com/dp/B0',
      title: 'Apple AirPods Pro 3 Wireless Earbuds',
      imageUrl: 'https://m.media-amazon.com/l.jpg',
      priceCents: 24900,
      currency: 'USD',
    });
  });

  it('LP-479: guesses a name from the link when the page cannot be read', () => {
    expect(titleFromLink('https://alta.ge/en/buds/apple-airpods-pro-3-p45903?srsltid=x')).toBe('Apple Airpods Pro 3');
    expect(titleFromLink('https://zoommer.ge/yursasmenebi-buds/apple-airpods-pro-3-mfhp4-white-p49677')).toBe('Apple Airpods Pro 3 MFHP4 White');
    expect(titleFromLink('https://www.amazon.com/Apple-AirPods-Pro-Wireless-Earbuds/dp/B0D1XD1ZV3/ref=sr_1_1')).toBe('Apple AirPods Pro Wireless Earbuds');
    expect(titleFromLink('https://www.ebay.com/itm/356123456789')).toBeUndefined();
    expect(titleFromLink('https://shop.example/')).toBeUndefined();
    expect(titleFromLink('not a link')).toBeUndefined();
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
