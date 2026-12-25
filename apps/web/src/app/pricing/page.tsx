import type { Metadata } from 'next';
import Link from 'next/link';
import { Check, Minus } from 'lucide-react';
import { LandingFooter, PublicHeader } from '../../components/landing';
import { PricingPlans } from '../../components/pricing-plans';
import { APP_WORDMARK, SUPPORT_EMAIL } from '../../lib/brand';

export const metadata: Metadata = {
  title: `Pricing · ${APP_WORDMARK}`,
  description: `${APP_WORDMARK} is free to use. Plus adds more of the AI: a meal photo for every meal and the AI coach every day.`,
};

/** What each plan has, row by row. `true` is a tick, `false` a dash, text is the amount. */
const ROWS: { group: string; rows: { label: string; free: string | boolean; plus: string | boolean }[] }[] = [
  {
    group: 'Tracking',
    rows: [
      { label: 'Food, training and weight, with your history', free: true, plus: true },
      { label: 'Barcode scanner and food database', free: true, plus: true },
      { label: 'Workout plans, records and rest timer', free: true, plus: true },
      { label: 'Private progress photos', free: 'One a day', plus: 'Up to 10 angles a day' },
      { label: 'A camera that lines you up with your last photo, and side-by-side comparison', free: false, plus: true },
    ],
  },
  {
    group: 'AI',
    rows: [
      { label: 'Meals read from a photo', free: '3 a month', plus: 'No monthly or daily limit' },
      { label: 'Nutrition labels read from a photo', free: false, plus: true },
      { label: 'AI coach', free: 'The assistant coach, a few messages a month', plus: 'Head coach and assistant coach' },
      { label: 'Coach credits', free: false, plus: '400 a month, more to buy' },
      { label: 'The coach remembers what matters to you', free: false, plus: true },
      { label: 'Progress photos compared by AI, in words', free: false, plus: 'Counts as a photo' },
    ],
  },
  {
    group: 'Sharing',
    rows: [
      { label: 'Posts, friends and messages', free: true, plus: true },
      { label: 'Pages of your own', free: 'Up to 3', plus: 'Up to 10' },
      { label: 'The verified mark, after a check', free: false, plus: true },
    ],
  },
];

const QUESTIONS = [
  {
    q: 'How does the free week work?',
    a: 'You choose monthly or yearly and give a card. Nothing is charged for seven days. If you cancel before the week ends you pay nothing; otherwise the first month or year is charged when it ends. Each account gets one free week.',
  },
  { q: 'Can I pay without the free week?', a: 'Yes. Skip it and Plus starts, and is charged, straight away.' },
  {
    q: 'How do I cancel?',
    a: 'In the app: Menu → AI this month → Manage subscription. Plus then runs to the end of the month or year you paid for and does not renew. You keep everything you logged, and you can take the cancellation back until it ends.',
  },
  { q: 'Can I get my money back?', a: 'Yes: a full refund within 14 days of your first payment, no reason needed.' },
  {
    q: 'I subscribed in the iPhone or Android app',
    a: 'Then Apple or Google bills it, in your store’s currency and at its price for your country, with the store’s own free trial. Change or cancel it in your App Store or Google Play subscriptions; refunds go through Apple or Google.',
  },
  {
    q: 'What are coach credits?',
    a: 'On Plus the assistant coach answers first and passes the bigger questions to the head coach. The coach’s answers use credits: a long, deep answer from the head coach uses more, a quick one from the assistant coach far fewer. Plus includes 400 credits a month, renewed on the 1st (unused ones do not carry over). If they run out, the assistant coach keeps answering until the 1st, or you can buy more: 150 credits for $4.99 or €4.99, or 350 for $10.99 or €10.99, on the web or in the iPhone app. Bought credits last 12 months and have no cash value.',
  },
  { q: 'Is tax included?', a: 'Yes. The price you see includes VAT or sales tax for your country, where it applies.' },
  { q: 'What happens to my data if I stop paying?', a: 'Nothing is deleted. You go back to Free, with all your food, training and posts where they were.' },
];

function Cell({ value, strong }: { value: string | boolean; strong?: boolean }) {
  if (value === true) return <Check size={18} className={strong ? 'mx-auto text-accent' : 'mx-auto text-ink-faint'} aria-label="Included" />;
  if (value === false) return <Minus size={18} className="mx-auto text-ink-faint/60" aria-label="Not included" />;
  return <span className={strong ? 'font-semibold text-ink' : 'text-ink-muted'}>{value}</span>;
}

/**
 * The public price list (owner, 2026-12-01; rebuilt in LP-96): readable without an account, as a
 * buyer and Paddle's review need. The allowances are the starting AI settings
 * (`defaultAiSettings()`) and the prices are `PLUS_PRICE_DEFAULT`, the same as the Paddle
 * catalogue: change this page in the same change as either (docs/modules/billing.md).
 */
export default function PricingPage() {
  return (
    <div className="mx-auto max-w-5xl px-5 pt-[var(--top-chrome)]">
      <PublicHeader />

      <section className="relative pb-4 pt-8 text-center sm:pt-12">
        <div aria-hidden className="pointer-events-none absolute left-1/2 top-0 -z-10 h-56 w-[36rem] max-w-full -translate-x-1/2 rounded-full bg-accent-solid/15 blur-3xl" />
        <p className="mx-auto inline-flex rounded-full border border-border bg-surface-raised px-3 py-1 text-xs font-medium text-ink-muted">Pricing</p>
        <h1 className="mx-auto mt-4 max-w-2xl text-4xl font-bold leading-tight tracking-tight sm:text-5xl">
          Free to track. Plus when you want more AI.
        </h1>
        <p className="mx-auto mt-4 max-w-xl text-base text-ink-muted">
          Tracking, sharing and messages cost nothing. Plus gives you a meal photo for every meal and the AI coach every day, for one price.
        </p>
      </section>

      <div className="py-6">
        <PricingPlans />
      </div>

      <section className="mx-auto max-w-4xl py-10" aria-label="Compare the plans">
        <h2 className="text-center text-2xl font-bold tracking-tight">Compare the plans</h2>
        <div className="card mt-6 overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border">
                <th scope="col" className="px-4 py-3 text-left font-medium text-ink-faint">
                  <span className="sr-only">Feature</span>
                </th>
                <th scope="col" className="w-[26%] px-2 py-3 text-center font-semibold">
                  Free
                </th>
                <th scope="col" className="w-[26%] bg-accent-solid/10 px-2 py-3 text-center font-semibold text-accent">
                  Plus
                </th>
              </tr>
            </thead>
            {ROWS.map((group) => (
              <tbody key={group.group}>
                <tr>
                  <th scope="colgroup" colSpan={2} className="px-4 pb-1 pt-4 text-left text-xs font-semibold uppercase tracking-wide text-ink-faint">
                    {group.group}
                  </th>
                  <td className="bg-accent-solid/10" />
                </tr>
                {group.rows.map((row) => (
                  <tr key={row.label} className="border-t border-border/60">
                    <th scope="row" className="px-4 py-3 text-left font-normal">
                      {row.label}
                    </th>
                    <td className="px-2 py-3 text-center">
                      <Cell value={row.free} />
                    </td>
                    <td className="bg-accent-solid/10 px-2 py-3 text-center">
                      <Cell value={row.plus} strong />
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
        <p className="mt-3 text-center text-xs text-ink-faint">
          Answering the AI&rsquo;s questions about a meal never counts against your photos. Plus has meal photos with no monthly or daily limit; very rapid or automated use may be slowed to
          protect the service (<Link href="/terms">terms</Link>, section 7).
        </p>
      </section>

      <section className="mx-auto max-w-3xl py-6" aria-label="Questions">
        <h2 className="text-center text-2xl font-bold tracking-tight">Questions</h2>
        <div className="mt-6 divide-y divide-border rounded-xl border border-border bg-surface-raised">
          {QUESTIONS.map((item) => (
            <details key={item.q} className="group px-5 py-4">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium [&::-webkit-details-marker]:hidden">
                {item.q}
                <span aria-hidden className="shrink-0 text-xl leading-none text-ink-faint transition group-open:rotate-45">
                  +
                </span>
              </summary>
              <p className="mt-2 text-sm leading-relaxed text-ink-muted">{item.a}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-3xl py-10 text-center">
        <h2 className="text-2xl font-bold tracking-tight">Start free today</h2>
        <p className="mt-2 text-sm text-ink-muted">Create an account in a minute. Add Plus whenever you like.</p>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          <Link href="/register" className="btn-primary px-5 py-2.5">
            Create a free account
          </Link>
          <Link href="/login" className="btn-ghost px-5 py-2.5">
            Sign in
          </Link>
        </div>
        <p className="mx-auto mt-8 max-w-2xl text-xs leading-relaxed text-ink-faint">
          Our order process is conducted by our online reseller Paddle.com, the Merchant of Record for all our orders. See{' '}
          <Link href="/refunds" className="text-accent hover:underline">
            Refunds and cancelling
          </Link>
          , the{' '}
          <Link href="/terms" className="text-accent hover:underline">
            Terms
          </Link>{' '}
          (section 7) and the{' '}
          <Link href="/privacy" className="text-accent hover:underline">
            Privacy Policy
          </Link>
          . Questions: <a href={`mailto:${SUPPORT_EMAIL}`} className="text-accent hover:underline">{SUPPORT_EMAIL}</a>.
        </p>
      </section>

      <LandingFooter />
    </div>
  );
}
