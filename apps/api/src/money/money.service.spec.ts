import { BadRequestException } from '@nestjs/common';
import type { FxContext, SpendPayment } from '@life-portal/shared-types';
import { MoneyService } from './money.service';

/** LP-596: a debt answer that cannot be paid changes nothing. */
describe('MoneyService.answer to a debt', () => {
  const payment = {
    id: 'p1', userId: 'u1', direction: 'out', kind: 'transfer', status: 'recorded',
    amountCents: 10_000, currency: 'EUR', day: '2026-12-20', bank: 'bog',
  } as unknown as SpendPayment;

  function build(fx: FxContext) {
    const moves = { deleteMany: jest.fn(), insertMany: jest.fn() };
    const spending = { one: jest.fn().mockResolvedValue(payment), setMove: jest.fn().mockResolvedValue(payment) };
    const loans = {
      list: jest.fn().mockResolvedValue([{ id: 'loan1', currency: 'GEL' }]),
      listPayments: jest.fn().mockResolvedValue([{ id: 'old', sourceRefId: 'p1' }]),
      removePayment: jest.fn(),
      addPayment: jest.fn(),
    };
    const fxService = { context: jest.fn().mockResolvedValue(fx) };
    const service = new MoneyService(
      {} as never, {} as never, moves as never, {} as never,
      spending as never, {} as never, {} as never, loans as never, {} as never, {} as never, fxService as never,
    );
    return { service, moves, spending, loans };
  }

  it('refuses before forgetting or saving anything when there is no rate', async () => {
    const { service, moves, spending, loans } = build({ displayCurrency: 'GEL', rates: {} });
    await expect(service.answer('u1', '2026-12-21', 'p1', { to: 'debt', targetId: 'loan1' })).rejects.toBeInstanceOf(BadRequestException);
    expect(moves.deleteMany).not.toHaveBeenCalled();
    expect(loans.removePayment).not.toHaveBeenCalled();
    expect(spending.setMove).not.toHaveBeenCalled();
    expect(loans.addPayment).not.toHaveBeenCalled();
  });

  it('pays the debt in its own currency when the rate is there', async () => {
    const { service, spending, loans } = build({ displayCurrency: 'GEL', rates: { EUR_GEL: 3 } });
    await service.answer('u1', '2026-12-21', 'p1', { to: 'debt', targetId: 'loan1' });
    expect(loans.removePayment).toHaveBeenCalledWith('u1', 'old');
    expect(spending.setMove).toHaveBeenCalled();
    expect(loans.addPayment).toHaveBeenCalledWith('u1', 'loan1', expect.objectContaining({ amountCents: 30_000, currency: 'GEL', sourceRefId: 'p1' }), '2026-12-21');
  });
});
