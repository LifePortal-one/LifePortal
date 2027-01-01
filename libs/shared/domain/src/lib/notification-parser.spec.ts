import { bankTextToKeep, readPaymentNotification, samePayment, type PaymentFace } from './notification-parser';

const paid = (raw: string) => {
  const reading = readPaymentNotification(raw);
  return reading.kind === 'payment' ? reading.parsed : reading;
};

describe('readPaymentNotification', () => {
  it.each([
    ['Corner Shop\n₾12.00', 1200, 'GEL'],
    ['Corner Shop\n12,50 ₾', 1250, 'GEL'],
    ['Corner Shop\nGEL 1,234.56', 123456, 'GEL'],
    ['Corner Shop\n1 234,56 ₾', 123456, 'GEL'],
    ['Corner Shop\n1.234 GEL', 123400, 'GEL'],
    ['Corner Shop\n$5.4', 540, 'USD'],
    ['Corner Shop\nUS$5.40', 540, 'USD'],
    ['Corner Shop\n-€7', 700, 'EUR'],
  ])('reads %j as Wallet prints it', (raw, amountCents, currency) => {
    expect(paid(raw)).toEqual({ direction: 'out', amountCents, currency, merchant: 'Corner Shop' });
  });

  it.each([
    ['JSC Bank of Georgia\nCorner Shop  Tbilisi\n32,47 ₾', 'bog', 3247],
    ['TBC Bank\nCorner Shop\u2003Tbilisi, Tbilisi\n155,00\u00a0₾', 'tbc', 15500],
    ['TBC Bank\nCorner Shop\n299,00 ₾', 'tbc', 29900],
  ])('knows the bank in %j and leaves out the city', (raw, bank, amountCents) => {
    expect(readPaymentNotification(raw)).toEqual({ kind: 'payment', bank, parsed: { direction: 'out', amountCents, currency: 'GEL', merchant: 'Corner Shop' } });
  });

  it('a bank and an amount without a shop is still a payment', () => {
    expect(readPaymentNotification('TBC Bank\n1,00 ₾')).toEqual({ kind: 'payment', bank: 'tbc', parsed: { direction: 'out', amountCents: 100, currency: 'GEL' } });
  });

  it('takes the shop and the card from around the amount, never the word Wallet', () => {
    expect(paid('Wallet\nCorner Shop\n₾12.00 •••• 1234')).toEqual({ direction: 'out', amountCents: 1200, currency: 'GEL', merchant: 'Corner Shop', cardLast4: '1234' });
    expect(paid('Wallet\nYou paid ₾12.00 at Corner Shop with Visa')).toMatchObject({ amountCents: 1200, merchant: 'Corner Shop' });
  });

  it('leaves the balance out', () => {
    expect(paid('Payment\nCorner Shop\n12.00 GEL\nBalance: 340.10 GEL')).toMatchObject({ amountCents: 1200, merchant: 'Corner Shop' });
  });

  it('reads a bank message shown as a notification with the bank’s own parser', () => {
    expect(paid('TBC\n12.00GEL\n(*1234)\nCorner Shop>Tbilisi GE\nNashti: 100.00GEL\n05/12/26 14:30')).toMatchObject({ amountCents: 1200, cardLast4: '1234', reportedBalanceCents: 10000, merchant: 'Corner Shop' });
  });

  it('says when the words are a bank message, so it can fill in for a notification', () => {
    expect(readPaymentNotification('12.00GEL\n(*1234)\nCorner Shop>Tbilisi GE\nNashti: 100.00GEL\n05/12/26 14:30')).toMatchObject({ kind: 'payment', isMessage: true, bank: 'tbc' });
    // Money in from BOG names no card.
    expect(readPaymentNotification('ჩარიცხვა: GEL185.46\nSomeone\n24.08.2026')).toMatchObject({ kind: 'payment', isMessage: true, bank: 'bog', parsed: { direction: 'in', amountCents: 18546, statedAt: '2026-08-24' } });
    expect(readPaymentNotification('TBC Bank\nCorner Shop\n12,00 ₾')).not.toHaveProperty('isMessage');
  });

  it('money in is money in', () => {
    expect(paid('Corner Shop\nRefund\n₾12.00')).toMatchObject({ direction: 'in', amountCents: 1200 });
  });

  it('never keeps a code, even one that names an amount', () => {
    expect(readPaymentNotification('Your code: 123456 for a payment of 25.00 GEL')).toEqual({ kind: 'ignored', why: 'code' });
    expect(readPaymentNotification('კოდი: 1234\n25.00 GEL')).toEqual({ kind: 'ignored', why: 'code' });
    expect(readPaymentNotification('123456 is your verification code')).toEqual({ kind: 'ignored', why: 'code' });
  });

  it('a shop with Code in its name is still a shop', () => {
    expect(paid('Code Cafe\n₾12.00 •••• 1234')).toMatchObject({ amountCents: 1200, merchant: 'Code Cafe' });
  });

  it('a declined payment is not spending, and words without money are nothing', () => {
    expect(readPaymentNotification('Corner Shop\n₾12.00\nDeclined')).toEqual({ kind: 'ignored', why: 'declined' });
    for (const text of [
      'Bank of Georgia\nOperacia uarkofilia 25.00 GEL',
      'Operacia uaryofilia 25.00 GEL',
      'Gadaxda ver shesrulda 9.50 GEL',
      'Tranzaqcia ar shesrulda 9.50 GEL',
      'Arasakmarisi tanxa 40.00 GEL',
    ])
      expect(readPaymentNotification(text)).toEqual({ kind: 'ignored', why: 'declined' });
    expect(readPaymentNotification('Your card was added to Wallet')).toEqual({ kind: 'ignored', why: 'noMoney' });
    expect(readPaymentNotification('')).toEqual({ kind: 'ignored', why: 'noMoney' });
  });

  it('asks when it cannot tell', () => {
    expect(readPaymentNotification('Get 50 GEL cashback this weekend')).toEqual({ kind: 'unsure' });
    expect(readPaymentNotification('Corner Shop\n₾12.00\n₾3.00')).toEqual({ kind: 'unsure' });
    expect(readPaymentNotification('London Shop\n£5.00')).toMatchObject({ kind: 'payment', parsed: { amountCents: 500, currency: 'GBP', merchant: 'London Shop' } });
    expect(readPaymentNotification('Oslo Shop\nkr 5.00')).toEqual({ kind: 'unsure' });
  });
});

describe('samePayment', () => {
  const face = (minute: number, more: Partial<PaymentFace> = {}): PaymentFace => ({ amountCents: 400, currency: 'GEL', direction: 'out', receivedAt: `2026-12-05T10:${String(minute).padStart(2, '0')}:00.000Z`, ...more });

  it('takes the nearest with the same money', () => {
    const [far, near] = [face(1), face(8)];
    expect(samePayment(face(9), [far, near])).toBe(near);
  });

  it('refuses another amount, currency, direction, card or time', () => {
    expect(samePayment(face(0), [face(0, { amountCents: 401 }), face(0, { currency: 'USD' }), face(0, { direction: 'in' }), face(11)])).toBeUndefined();
    expect(samePayment(face(0, { cardLast4: '1111' }), [face(0, { cardLast4: '2222' })])).toBeUndefined();
    expect(samePayment(face(0, { bank: 'tbc' }), [face(0, { bank: 'bog' })])).toBeUndefined();
    expect(samePayment(face(0, { cardLast4: '1111' }), [face(0)])).toBeDefined();
  });
});

describe('bankTextToKeep', () => {
  it('keeps what a bank says that is no payment', () => {
    expect(bankTextToKeep('TBC SMS\nTransaction declined\n12.00GEL')).toBe('tbc');
    expect(bankTextToKeep('Bank of Georgia\nOperacia uarkofilia 25.00 GEL')).toBe('bog');
    expect(bankTextToKeep('4444\nსესხის გადახდის თარიღი ახლოვდება')).toBe('bog');
    expect(bankTextToKeep('444 4\nYour statement is ready')).toBe('bog');
    expect(bankTextToKeep('TBC Bank\nCard added')).toBe('tbc');
  });

  it('never keeps a code or a password, however it is worded', () => {
    expect(bankTextToKeep('TBC SMS\nKodi internet bankshi shesasvlelad aris 123456')).toBeNull();
    expect(bankTextToKeep('TBC SMS\nერთჯერადი პაროლი თქვენი ანგარიშისთვის 1234')).toBeNull();
    expect(bankTextToKeep('4444\n123456')).toBeNull();
    // An amount far from the code would otherwise queue the text to be filled in by hand.
    expect(readPaymentNotification('TBC SMS\nKodi shesyidvis dasadastureblad 25.00 GEL at the shop: 123456')).toEqual({ kind: 'ignored', why: 'code' });
  });

  it('keeps nothing that is not from a bank', () => {
    expect(bankTextToKeep('Someone\nSee you at the TBC Bank')).toBeNull();
    expect(bankTextToKeep('')).toBeNull();
  });
});
