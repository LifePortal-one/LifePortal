import {
  parseBankMessage,
  parseBogMessage,
  parseTbcMessage,
  isTransferRoute,
} from './sms-parsers';

/** Verbatim from the owner's phone. If a bank changes its wording, one of these fails. */
const BOG_PAYMENT = `გადახდა: GEL4.00
Card:***9582
Georgian Coffee Group>Tbilisi GE
23.08.2026`;

const BOG_PAYMENT_WITH_POINTS = `გადახდა: GEL17.79
Card:***9582
Fresco
დაგერიცხა: 35.58 PLUS
სულ: 1,975.28 PLUS
23.08.2026`;

const BOG_CREDIT = `ჩარიცხვა: GEL185.46
იმ ანი ბეროშვილი
24.08.2026`;

const TBC_PAYMENT = `186.48GEL
(*6810)
Gulfclub
Nashti: 1285.82GEL
dagibrunda: 0.93GEL
Ertgul kulabashi gaqvs: 10.14GEL
23/08/26 23:38`;

describe('parseBogMessage', () => {
  it('reads a card payment, stripping the city from the merchant', () => {
    expect(parseBogMessage(BOG_PAYMENT)).toEqual({
      direction: 'out',
      amountCents: 400,
      currency: 'GEL',
      merchant: 'Georgian Coffee Group',
      cardLast4: '9582',
      statedAt: '2026-08-23',
    });
  });

  it('never reads a PLUS loyalty line as an amount or a balance', () => {
    const parsed = parseBogMessage(BOG_PAYMENT_WITH_POINTS);
    // 35.58 and 1,975.28 are points. Only the GEL17.79 on the keyword line is money.
    expect(parsed).toEqual({
      direction: 'out',
      amountCents: 1779,
      currency: 'GEL',
      merchant: 'Fresco',
      cardLast4: '9582',
      statedAt: '2026-08-23',
    });
    expect(parsed?.reportedBalanceCents).toBeUndefined();
    expect(parsed?.amountCents).not.toBe(197528);
    expect(parsed?.amountCents).not.toBe(3558);
  });

  it('records an incoming credit as direction "in", with the sender as the merchant', () => {
    expect(parseBogMessage(BOG_CREDIT)).toEqual({
      direction: 'in',
      kind: 'transfer',
      amountCents: 18546,
      currency: 'GEL',
      merchant: 'იმ ანი ბეროშვილი',
      statedAt: '2026-08-24',
    });
  });

  it('gives a date-only statedAt, because BOG prints no time', () => {
    expect(parseBogMessage(BOG_PAYMENT)?.statedAt).toBe('2026-08-23');
  });

  it('handles a thousands separator in the amount itself', () => {
    const parsed = parseBogMessage(
      'გადახდა: GEL1,975.28\nCard:***9582\nFresco\n23.08.2026',
    );
    expect(parsed?.amountCents).toBe(197528);
  });

  it('returns null when the amount line is missing', () => {
    expect(parseBogMessage('Card:***9582\nFresco\n23.08.2026')).toBeNull();
  });

  it('returns null for an unsupported currency rather than guessing lari', () => {
    expect(
      parseBogMessage('გადახდა: XYZ4.00\nCard:***9582\nFresco'),
    ).toBeNull();
  });

  it('returns null for garbage', () => {
    expect(parseBogMessage('Your OTP is 4821')).toBeNull();
    expect(parseBogMessage('')).toBeNull();
  });
});

describe('parseTbcMessage', () => {
  it('reads the keyword-less first line as the amount', () => {
    expect(parseTbcMessage(TBC_PAYMENT)).toEqual({
      direction: 'out',
      amountCents: 18648,
      currency: 'GEL',
      merchant: 'Gulfclub',
      cardLast4: '6810',
      reportedBalanceCents: 128582,
      reportedBalanceCurrency: 'GEL',
      cashbackCents: 93,
      statedAt: '2026-08-23T23:38:00',
    });
  });

  it('keeps the balance currency apart from a foreign payment’s', () => {
    // A $10 charge on a lari card: the amount is USD, `Nashti` stays GEL.
    const parsed = parseTbcMessage(
      '10.00USD\n(*6810)\nAMZN Mktp\nNashti: 1258.82GEL\n24/08/26 12:00',
    );
    expect(parsed?.currency).toBe('USD');
    expect(parsed?.amountCents).toBe(1000);
    expect(parsed?.reportedBalanceCents).toBe(125882);
    expect(parsed?.reportedBalanceCurrency).toBe('GEL');
  });

  it('keeps cashback distinct from the amount and never nets it off', () => {
    const parsed = parseTbcMessage(TBC_PAYMENT);
    // dagibrunda accrues to the loyalty pot: 10.14 +0.93 never moves Nashti.
    expect(parsed?.cashbackCents).toBe(93);
    expect(parsed?.amountCents).toBe(18648);
    expect(parsed?.amountCents).not.toBe(18648 - 93);
  });

  it('ignores the loyalty balance entirely', () => {
    const parsed = parseTbcMessage(TBC_PAYMENT);
    // 10.14GEL is `Ertgul kulabashi gaqvs` — not the balance, not the merchant, not the amount.
    expect(parsed?.reportedBalanceCents).toBe(128582);
    expect(parsed?.merchant).toBe('Gulfclub');
    expect(parsed?.amountCents).toBe(18648);
  });

  it('parses a thousands separator in Nashti', () => {
    const parsed = parseTbcMessage(
      '6.95GEL\n(*6810)\nmcdonald s draivi\nNashti: 1,278.87GEL\n24/08/26 09:05',
    );
    expect(parsed?.reportedBalanceCents).toBe(127887);
    expect(parsed?.amountCents).toBe(695);
    expect(parsed?.merchant).toBe('mcdonald s draivi');
  });

  it('keeps a messy merchant verbatim', () => {
    const parsed = parseTbcMessage(
      '22.19GEL\n(*6810)\nFENIX 222 LLC\nNashti: 1242.23GEL',
    );
    expect(parsed?.merchant).toBe('FENIX 222 LLC');
    expect(parsed?.statedAt).toBeUndefined();
  });

  it('returns null when the first line is not an amount', () => {
    expect(
      parseTbcMessage('(*6810)\nGulfclub\nNashti: 1285.82GEL\n23/08/26 23:38'),
    ).toBeNull();
  });

  it('returns null for garbage', () => {
    expect(parseTbcMessage('TBC: your statement is ready')).toBeNull();
    expect(parseTbcMessage('   ')).toBeNull();
  });
});

describe('parseBankMessage', () => {
  it('uses the named bank', () => {
    expect(parseBankMessage(BOG_PAYMENT, 'bog')?.amountCents).toBe(400);
    expect(parseBankMessage(TBC_PAYMENT, 'tbc')?.amountCents).toBe(18648);
  });

  it('returns null when the named bank does not recognise the message', () => {
    expect(parseBankMessage(TBC_PAYMENT, 'bog')).toBeNull();
    expect(parseBankMessage(BOG_PAYMENT, 'tbc')).toBeNull();
  });

  it('tries both when the sender is unknown', () => {
    expect(parseBankMessage(BOG_PAYMENT)?.cardLast4).toBe('9582');
    expect(parseBankMessage(TBC_PAYMENT)?.cardLast4).toBe('6810');
    expect(parseBankMessage('Your OTP is 4821')).toBeNull();
  });
});

describe('money that moves without a purchase (LP-576)', () => {
  it.each([
    ['Gadaricxva:\n50.00 GEL\nTBC CARD\n30/12/2026', { direction: 'out', kind: 'transfer', amountCents: 5000, currency: 'GEL', statedAt: '2026-12-30' }],
    ['Charicxva: 1,250.00 USD\nTBC CARD\n04/12/2026', { direction: 'in', kind: 'transfer', amountCents: 125000, currency: 'USD', statedAt: '2026-12-04' }],
    ['Sakutar angarishebze gadaricxva:\n1250.00 USD\n04/12/2026', { direction: 'out', kind: 'own', amountCents: 125000, currency: 'USD', statedAt: '2026-12-04' }],
    ['Konvertacia:\n20.72 GEL\n8.00 USD\nKursi: 2.59\n30/12/2026', { direction: 'out', kind: 'exchange', amountCents: 2072, currency: 'GEL', exchangedCents: 800, exchangedCurrency: 'USD', statedAt: '2026-12-30' }],
  ])('TBC: %s', (raw, parsed) => {
    expect(parseTbcMessage(raw)).toEqual(parsed);
    expect(parseBogMessage(raw)).toBeNull();
  });

  it.each([
    ['გასავალი: GEL50.00\nGE00***0000GEL\n19.12.2026', { direction: 'out', kind: 'transfer', amountCents: 5000, currency: 'GEL', statedAt: '2026-12-19' }],
    ['განაღდება: GEL10.00\nCard:***1111\n05.12.2026', { direction: 'out', kind: 'cash', amountCents: 1000, currency: 'GEL', cardLast4: '1111', statedAt: '2026-12-05' }],
    ['ჩარიცხვა: GEL50.00\nCard:***1111\nTBC_P2P>Tbilisi GE\n19.12.2026', { direction: 'in', kind: 'transfer', amountCents: 5000, currency: 'GEL', cardLast4: '1111', merchant: 'TBC_P2P', statedAt: '2026-12-19' }],
    ['ჩარიცხვა: GEL100.00\nCard:***2222-დან\nGE00BG***0000GEL-ზე\n07.11.2026', { direction: 'in', kind: 'own', amountCents: 10000, currency: 'GEL', cardLast4: '2222', statedAt: '2026-11-07' }],
    ['კონვერტაცია\nUSD2.00\nGEL5.17\nკურსი: 2.5890\n11.10.2026', { direction: 'out', kind: 'exchange', amountCents: 200, currency: 'USD', exchangedCents: 517, exchangedCurrency: 'GEL', statedAt: '2026-10-11' }],
    // A refund to the card, and a bill paid from the account, are a shop's.
    ['ჩარიცხვა: GEL9.00\nCard:***1111\nCorner Shop\n19.12.2026', { direction: 'in', amountCents: 900, currency: 'GEL', cardLast4: '1111', merchant: 'Corner Shop', statedAt: '2026-12-19' }],
    ['გადახდა: GEL51.00\nGE00***0000GEL\nInternet company\nდაგერიცხა: 102.00 PLUS\nსულ: 2,576.00 PLUS\n02.11.2026', { direction: 'out', amountCents: 5100, currency: 'GEL', merchant: 'Internet company', statedAt: '2026-11-02' }],
  ])('BOG: %s', (raw, parsed) => {
    expect(parseBogMessage(raw)).toEqual(parsed);
    expect(parseTbcMessage(raw)).toBeNull();
  });

  it.each([
    ['gadaxda\n80.00GEL \nPower company\nID:000000\n19/06/2026 22:28:11', { direction: 'out', amountCents: 8000, currency: 'GEL', merchant: 'Power company', statedAt: '2026-06-19T22:28:11' }],
    ['Mobiluris shevseba\n35.00GEL\nAccount refill (mobile)\nID: 000000000\n01/08/2026', { direction: 'out', amountCents: 3500, currency: 'GEL', merchant: 'Account refill (mobile)', statedAt: '2026-08-01' }],
    // What is still owed is no balance, and this text alone has a decimal comma.
    ['Ganvadeba-s daparva: 51,5GEL\nNashti: 154,5GEL\n24/06/2026', { direction: 'out', amountCents: 5150, currency: 'GEL', merchant: 'Instalment', statedAt: '2026-06-24' }],
    ['Ukugatareba:\n2.45 GEL\n(*1111)\nCorner Shop\nnashti: 100.54 GEL \n15/06/26 18:42', { direction: 'in', amountCents: 245, currency: 'GEL', cardLast4: '1111', merchant: 'Corner Shop', reportedBalanceCents: 10054, reportedBalanceCurrency: 'GEL', statedAt: '2026-06-15T18:42:00' }],
    ['charitskhva: 200.00GEL\n(*1111) JSC BOG P2P TRANSFER Nashti: 223.96GEL \n01/07/26 08:39', { direction: 'in', kind: 'transfer', amountCents: 20000, currency: 'GEL', cardLast4: '1111', merchant: 'JSC BOG P2P TRANSFER', reportedBalanceCents: 22396, reportedBalanceCurrency: 'GEL', statedAt: '2026-07-01T08:39:00' }],
    ['51.00GEL\n(*1111)\nJSC BOG P2P TRANSFER\nNashti: 69.97GEL\n \n26/06/26 18:22', { direction: 'out', kind: 'transfer', amountCents: 5100, currency: 'GEL', cardLast4: '1111', merchant: 'JSC BOG P2P TRANSFER', reportedBalanceCents: 6997, reportedBalanceCurrency: 'GEL', statedAt: '2026-06-26T18:22:00' }],
    ['1200.00TRY\n(*1111)\nAirport Cafe\nNashti: 415.30GEL\n \n20/11/26 14:05', { direction: 'out', amountCents: 120000, currency: 'TRY', cardLast4: '1111', merchant: 'Airport Cafe', reportedBalanceCents: 41530, reportedBalanceCurrency: 'GEL', statedAt: '2026-11-20T14:05:00' }],
    ['Nagdi pulis shetana:\nTanxa: 500.00 USD\nAngarishi: TBC CARD\n08/09/2026\nGmadlobt', { direction: 'in', kind: 'cash', amountCents: 50000, currency: 'USD', statedAt: '2026-09-08' }],
  ])('TBC, LP-613: %s', (raw, parsed) => {
    expect(parseTbcMessage(raw)).toEqual(parsed);
    expect(parseBogMessage(raw)).toBeNull();
  });

  it.each([
    ['გადაირიცხა: GEL200.00\nGE00BG***0000GEL-დან\nCard:***2222-ზე\n01.07.2026', { direction: 'out', kind: 'transfer', amountCents: 20000, currency: 'GEL', statedAt: '2026-07-01' }],
    ['გადარიცხვა: GEL32.00\nCard:***1111\nTBC_P2P>Tbilisi GE\n14.07.2026', { direction: 'out', kind: 'transfer', amountCents: 3200, currency: 'GEL', cardLast4: '1111', merchant: 'TBC_P2P', statedAt: '2026-07-14' }],
    ['კონვერტაცია\nGE00***0000GEL-დან GEL100.00\nGE00***0000EUR-ზე EUR32.70\nკურსი: 3.0580\n05.07.2026', { direction: 'out', kind: 'exchange', amountCents: 10000, currency: 'GEL', exchangedCents: 3270, exchangedCurrency: 'EUR', statedAt: '2026-07-05' }],
    ['ნაწილ-ნაწილ გადახდა: 129.00 GEL\nსახელი: ნაწილ-ნაწილ, 00000000\n08.08.2026', { direction: 'out', amountCents: 12900, currency: 'GEL', merchant: 'Instalment', statedAt: '2026-08-08' }],
  ])('BOG, LP-613: %s', (raw, parsed) => {
    expect(parseBogMessage(raw)).toEqual(parsed);
    expect(parseTbcMessage(raw)).toBeNull();
  });

  it('refuses an amount it cannot read, a declined payment and half an exchange', () => {
    expect(parseTbcMessage('Gadaricxva:\nTBC CARD\n30/12/2026')).toBeNull();
    expect(parseTbcMessage('Konvertacia:\n20.72 GEL\nKursi: 2.59')).toBeNull();
    expect(parseBogMessage('გადახდა ვერ შესრულდა: GEL60.00\nCard:***1111\nShop')).toBeNull();
    expect(parseBogMessage('კონვერტაცია\nUSD2.00\n11.10.2026')).toBeNull();
  });
});

describe('isTransferRoute (LP-583)', () => {
  it.each([
    ['TBC_P2P', true],
    ['BOG P2P', true],
    ['JSC BOG P2P TRANSFER', true],
    ['P2P', true],
    ['Wolt', false],
    ['P2P Market', false],
    [undefined, false],
  ])('%s → %s', (merchant, expected) => {
    expect(isTransferRoute(merchant)).toBe(expected);
  });
});
