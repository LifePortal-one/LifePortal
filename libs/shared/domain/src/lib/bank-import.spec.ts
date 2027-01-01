import { newBankMessages, splitBankMessages, type KnownPayment } from './bank-import';

const bog = (amount: string, shop: string, date: string) => `გადახდა: GEL${amount}\nCard:***1111\n${shop}\n${date}`;
const tbc = (amount: string, shop: string, when: string) => `${amount}GEL\n(*2222)\n${shop}\nNashti: 10.00GEL\ndagibrunda: 0.01GEL\nErtgul kulabashi gaqvs: 1.00GEL\n${when}`;
import { readPaymentNotification } from './notification-parser';

describe('splitBankMessages', () => {
  it('splits both banks from one paste, with or without blank lines, and dates each by itself', () => {
    const { messages, unread } = splitBankMessages([bog('4.00', 'Corner Cafe', '23.08.2026'), tbc('12.50', 'Market', '24/08/26 01:10'), '', bog('7.10', 'Bakery', '25.08.2026')].join('\n'));
    expect(unread).toEqual([]);
    expect(messages.map((m) => [m.bank, m.parsed.amountCents, m.parsed.merchant, m.day])).toEqual([
      ['bog', 400, 'Corner Cafe', '2026-08-23'],
      // 01:10 belongs to the day before, as everywhere else.
      ['tbc', 1250, 'Market', '2026-08-23'],
      ['bog', 710, 'Bakery', '2026-08-25'],
    ]);
  });

  it('gives back what it cannot read, and what has no usable date', () => {
    const { messages, unread, skipped } = splitBankMessages(['Transfer sent\nto someone', '', bog('4.00', 'Cafe', '23.08.2026'), 'stray line', '', 'გადახდა: GEL9.00\nCafe', '', bog('5.00', 'Cafe', '45.13.2026')].join('\n'));
    expect(messages).toHaveLength(1);
    // Texts without money have nothing to record, so they are only counted.
    expect(skipped).toBe(2);
    expect(unread).toEqual(['გადახდა: GEL9.00\nCafe', bog('5.00', 'Cafe', '45.13.2026')]);
  });
});

describe('a whole conversation pasted', () => {
  it('reads transfers and conversions beside payments, whose amounts stand alone on a line too', () => {
    const { messages, unread } = splitBankMessages(
      ['Gadaricxva:\n50.00 GEL\nTBC CARD\n30/12/2026', 'Konvertacia:\n20.00 GEL\n8.00 USD\nKursi: 2.5\n30/12/2026', '1.00 GEL\n(*2222)\nTRANSPORT\n30/12/26 14:48\nhttps://link.example/tr', 'Charicxva: 150.00 GEL\nTBC CARD\n30/12/2026', 'კონვერტაცია\nUSD2.00\nGEL5.00\nკურსი: 2.5\n11.10.2026', tbc('9.00', 'Market', '30/12/26 12:10')].join('\n'),
    );
    expect(unread).toEqual([]);
    expect(messages.map((m) => [m.bank, m.parsed.kind, m.parsed.direction, m.parsed.amountCents, m.day])).toEqual([
      ['tbc', 'transfer', 'out', 5000, '2026-12-30'],
      ['tbc', 'exchange', 'out', 2000, '2026-12-30'],
      ['tbc', undefined, 'out', 100, '2026-12-30'],
      ['tbc', 'transfer', 'in', 15000, '2026-12-30'],
      ['bog', 'exchange', 'out', 200, '2026-10-11'],
      ['tbc', undefined, 'out', 900, '2026-12-30'],
    ]);
  });

  it('counts ads, codes and declined payments, and hides nothing that closes with a date', () => {
    const { messages, unread, skipped } = splitBankMessages(
      [bog('4.00', 'Cafe', '23.08.2026'), '', 'Fee: GEL3.00\n24.08.2026', '', '🚀 Win for $1!', '', 'More here: https://go.bog.app/x/y\n#OFF 12345', '', 'Code: 11111\nSHOP\nUSD0.00 (***2222)', '', 'გადახდა ვერ შესრულდა: GEL60.00\nCard:***1111\nShop', '', bog('5.00', 'Cafe', '25.08.2026')].join('\n'),
    );
    expect(messages).toHaveLength(2);
    expect(unread).toEqual(['Fee: GEL3.00\n24.08.2026']);
    expect(skipped).toBe(3);
  });

  it('never takes a transfer for a Wallet purchase of the same amount, but knows one entered by hand', () => {
    const { messages } = splitBankMessages('Gadaricxva:\n50.00 GEL\nTBC CARD\n30/12/2026');
    const known: KnownPayment = { amountCents: 5000, currency: 'GEL', direction: 'out', day: '2026-12-30', source: 'notification', raw: 'Wallet\nShop\n50,00 ₾' };
    expect(newBankMessages(messages, [known]).already).toBe(0);
    expect(newBankMessages(messages, [{ ...known, source: 'manual', raw: undefined }]).already).toBe(1);
  });
});

describe('newBankMessages', () => {
  const coffee = bog('4.00', 'Cafe', '23.08.2026');
  const known = (over: Partial<KnownPayment>): KnownPayment => ({ amountCents: 400, currency: 'GEL', direction: 'out', day: '2026-08-23', source: 'sms', ...over });
  const pasted = (...texts: string[]) => splitBankMessages(texts.join('\n')).messages;

  it('keeps the second of two equal coffees when only one is recorded', () => {
    expect(newBankMessages(pasted(coffee, coffee), [known({ raw: `${coffee}\n` })])).toMatchObject({ already: 1, fresh: [{}] });
    expect(newBankMessages(pasted(coffee, coffee), [known({ raw: coffee }), known({ raw: coffee })])).toEqual({ already: 2, fresh: [] });
  });

  it('knows a payment entered by hand or from Wallet by its amount and day, once', () => {
    expect(newBankMessages(pasted(coffee, coffee), [known({ source: 'manual' })])).toMatchObject({ already: 1, fresh: [{}] });
    expect(newBankMessages(pasted(coffee), [known({ source: 'notification', raw: 'Wallet\nCafe\n4,00 ₾', day: '2026-08-22' })]).already).toBe(0);
  });

  it('knows a message told second (the twin), and does not count that row twice', () => {
    const row = known({ source: 'notification', raw: 'Wallet\nCafe\n4,00 ₾', twin: { raw: coffee } });
    expect(newBankMessages(pasted(coffee, coffee), [row])).toMatchObject({ already: 1, fresh: [{}] });
  });
});

describe('the texts banks send for bills, instalments and money taken back (LP-613)', () => {
  const real = [
    'gadaxda\n80.00GEL \nPower company\nID:000000\n19/06/2026 22:28:11',
    'Ganvadeba-s daparva: 51,5GEL\nNashti: 154,5GEL\n24/06/2026',
    'Ukugatareba:\n2.45 GEL\n(*1111)\nCorner Shop\nnashti: 100.54 GEL \n15/06/26 18:42',
    'charitskhva: 200.00GEL\n(*1111) JSC BOG P2P TRANSFER Nashti: 223.96GEL \n01/07/26 08:39',
    'Nagdi pulis shetana:\nTanxa: 500.00 USD\nAngarishi: TBC CARD\n08/09/2026\nGmadlobt',
    'ნაწილ-ნაწილ გადახდა: 129.00 GEL\nსახელი: ნაწილ-ნაწილ, 00000000\n08.08.2026',
  ];
  const notNow = [
    'CORNER SHOP LLC-shi  12.52 gadaxdistvis dagericxa  0.13GEL',
    'MC TBC CARD (*1111) CORNER SHOP-s mier dainitsirebulia  28.00 EUR-is  dabruneba, khelmisatsvdomi ikneba 2-5 dgheshi.',
    'გადახდა: 129.00 GEL\nობიექტი: მაღაზია\nნაწილ-ნაწილ \nI გადახდის თარიღი: 19.08.2026',
  ];
  it('reads each from a paste, and from the phone as it comes', () => {
    const { messages, unread } = splitBankMessages(real.join('\n\n'));
    expect(unread).toEqual([]);
    expect(messages.map((each) => each.parsed.amountCents)).toEqual([8000, 5150, 245, 20000, 50000, 12900]);
    for (const text of real) expect(readPaymentNotification(text)).toMatchObject({ kind: 'payment', isMessage: true });
  });
  it('records nothing for cashback, a refund still to come, or the day something is bought in instalments', () => {
    for (const text of notNow) expect(readPaymentNotification(text)).toEqual({ kind: 'ignored', why: 'noMoney' });
    expect(splitBankMessages(notNow.join('\n\n'))).toMatchObject({ messages: [], unread: [], skipped: 3 });
  });
});
