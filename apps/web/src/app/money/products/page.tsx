'use client';

import { useEffect, useState } from 'react';
import type { BoughtProduct, BoughtProducts, SpendPayment } from '@life-portal/shared-types';
import { formatCents, formatDay, unitCents } from '@life-portal/shared-domain';
import { AppShell, PageHeader } from '../../../components/app-shell';
import { CategorySheet } from '../../../components/money/category-sheet';
import { Card, Divider, Line, Note, useToday } from '../../../components/money/parts';
import { EmptyState, ErrorNote, Input, Spinner } from '../../../components/ui';
import { useApi } from '../../../lib/hooks';

export default function ProductsPage() {
  return (
    <AppShell>
      <PageHeader title="What I bought" />
      <Products />
    </AppShell>
  );
}

const each = (row: BoughtProduct) => `${formatCents(unitCents(row), row.currency)}${row.unit === 'kg' ? ' a kilo' : row.unit === 'l' ? ' a litre' : ' each'}`;

/** LP-623: every product on every receipt, to look up when it was bought and for how much. */
function Products() {
  const today = useToday();
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState<string>();
  useEffect(() => {
    const wait = setTimeout(() => setSearch(text.trim()), 300);
    return () => clearTimeout(wait);
  }, [text]);
  const { data, error } = useApi<BoughtProducts>(`/spending/receipts/products?q=${encodeURIComponent(search)}`, { keepPreviousData: true });
  const payment = useApi<SpendPayment>(open ? `/spending/payments/${open}` : null);
  if (error) return <ErrorNote message={(error as Error).message} />;
  if (!data || !today) return <Spinner label="Opening…" />;
  if (!data.receipts) return <EmptyState message="No products yet. Open a payment and add its receipt." />;
  return (
    <div className="space-y-3">
      <Input type="search" aria-label="Find a product" placeholder="Eggs" value={text} onChange={(event) => setText(event.target.value)} />
      <Card>
        <Note>{data.found === 0 ? 'Nothing like that on your receipts.' : `${data.found} bought, the newest first${data.found > data.rows.length ? `. The last ${data.rows.length} are shown` : ''}`}</Note>
        {data.rows.map((row, place) => (
          <div key={place} className="space-y-3">
            <Divider />
            <button type="button" className="block min-h-11 w-full" onClick={() => setOpen(row.paymentId)}>
              <Line name={row.name} sub={[row.shop, formatDay(row.day)].filter(Boolean).join(' · ')} amount={formatCents(row.cents, row.currency)} under={!!row.count && row.count !== 1 && each(row)} />
            </button>
          </div>
        ))}
      </Card>
      {payment.error && <ErrorNote message={(payment.error as Error).message} />}
      {open && payment.data && <CategorySheet payment={payment.data} today={today} onClose={() => setOpen(undefined)} />}
    </div>
  );
}
