import { newBankMessages, splitBankMessages, type KnownPayment } from './bank-import';

const bog = (amount: string, shop: string, date: string) => `გადახდა: GEL${amount}\nCard:***1111\n${shop}\n${date}`;
const tbc = (amount: string, shop: string, when: string) => `${amount}GEL\n(*2222)\n${shop}\nNashti: 10.00GEL\ndagibrunda: 0.01GEL\nErtgul kulabashi gaqvs: 1.00GEL\n${when}`;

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
    const { messages, unread } = splitBankMessages(['Transfer sent\nto someone', '', bog('4.00', 'Cafe', '23.08.2026'), 'stray line', '', 'გადახდა: GEL9.00\nCafe', '', bog('5.00', 'Cafe', '45.13.2026')].join('\n'));
    expect(messages).toHaveLength(1);
    expect(unread).toEqual(['Transfer sent\nto someone', 'stray line', 'გადახდა: GEL9.00\nCafe', bog('5.00', 'Cafe', '45.13.2026')]);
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
