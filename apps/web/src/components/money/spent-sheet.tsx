'use client';

import type { MoneyOverview } from '@life-portal/shared-types';
import { useApi, useDefaultCurrency } from '../../lib/hooks';
import { PaymentSheet, type SheetPayment, type SheetSource } from '../payment-sheet';
import { refreshMoney } from './parts';

/** The existing "what was it for" sheet, with the budget lines it needs. */
export function SpentSheet({ payment, today, onClose }: { payment: SheetPayment; today: string; onClose: () => void }) {
  const overview = useApi<SheetSource>(`/spending?today=${today}`);
  const money = useApi<MoneyOverview>(`/money?today=${today}`);
  const currency = useDefaultCurrency();
  if (!overview.data) return null;
  const known = overview.data.payments.find((each) => each.id === payment.id) ?? payment;
  return <PaymentSheet payment={known} ladder={overview.data.ladder} displayCurrency={currency} purposes={money.data?.categories.spent} onClose={onClose} onChanged={refreshMoney} />;
}
