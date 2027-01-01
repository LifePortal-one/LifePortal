'use client';

import { useState } from 'react';
import type { Currency, EsppPlan, EsppProjection, FxContext } from '@life-portal/shared-types';
import { formatCents, formatDay } from '@life-portal/shared-domain';
import { Card, Line, MONEY_FILL, Note } from '../money/parts';
import { EstimateMark } from '../ui';
import { realUnder, shares, shownIn } from './figures';

const about = (quantity: number) => `about ${shares(Math.round(quantity * 10) / 10)}`;

/** What the employee share plan is expected to bring: the next purchase first, the rest on request. */
export function SharePlan({ projection, plan, fx }: { projection: EsppProjection; plan?: EsppPlan; fx: FxContext }) {
  const [all, setAll] = useState(false);
  const currency: Currency = plan?.currency ?? 'USD';
  const [next] = projection.grants;
  if (!next) return null;
  return (
    <Card title={`${projection.symbol} share plan`} aside={plan && `${Math.round(plan.discountPct * 100)}% off`}>
      {(all ? projection.grants : [next]).map((grant) => (
        <Line
          key={grant.purchaseDate}
          fill={MONEY_FILL.stock}
          name={<>{formatDay(grant.purchaseDate)}<EstimateMark basis={grant.basis} /></>}
          sub={`${about(grant.estimatedShares)} at ${formatCents(grant.purchasePriceCents, currency)}`}
          amount={shownIn(grant.contributionCents, currency, fx)}
          under={<span className="text-success">+{shownIn(grant.discountValueCents, currency, fx)} from the discount</span>}
        />
      ))}
      <Line name={`By ${formatDay(projection.through)}`} sub={`${about(projection.totalEstimatedShares)}, for ${shownIn(projection.totalContributionCents, currency, fx)}`} amount={<>{shownIn(projection.valueAtTargetCents, currency, fx)}<EstimateMark basis={projection.assumptions.join(' ')} /></>} under={realUnder(projection.valueAtTargetCents, currency, fx) ?? 'at target'} />
      {all && projection.assumptions.map((line) => <Note key={line}>{line}</Note>)}
      <button type="button" className="min-h-11 text-[15px] font-semibold text-accent" onClick={() => setAll(!all)}>{all ? 'Show less' : 'All purchases, and what is assumed'}</button>
    </Card>
  );
}
