import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getProduct } from '@/lib/catalog';
import { FREE_SHIPPING_CENTS_THRESHOLD, FLAT_SHIPPING_CENTS } from '@/lib/checkout-pricing';
import { deriveBundles, money } from '@/lib/product-types';
import { LpEmailCapture } from '@/components/lp/LpEmailCapture';
import { LANDERS, landerBySlug } from '../landers';
import { arrivalWindow } from '../../lib/arrival';
import { LanderHeader, LanderFooter, Kicker, STORE } from '../../lib/LanderFrame';
import { BuyBox } from './BuyBox';

/**
 * Paid-search landing page for one product. Served at meritsciences.com/buy/<slug>
 * under the (land) root, so there is no nav, cart drawer, footer or popup:
 * the page a Google click lands on is the page Google's reviewer sees, and
 * the only way forward is the buy button.
 *
 * What is deliberately absent, because Google's healthcare policy and the
 * FDA's 2026 letters both read it as a sale for use: what the compound does,
 * dosing, reconstitution, bacteriostatic water, syringes, reviews that
 * describe effects. The page sells the price, the arrival date, the
 * reliability of the shipment and the lot report, and nothing else.
 */

export const dynamic = 'force-dynamic';

export function generateStaticParams() {
  return LANDERS.map((l) => ({ slug: l.slug }));
}

export async function generateMetadata({ params }: { params: { slug: string } }) {
  const l = landerBySlug(params.slug);
  return {
    // The (land) layout's title template appends the brand.
    title: l ? l.h1 : 'Merit Sciences',
    description: l
      ? `${l.h1}. Price and arrival date shown up front. $9.99 flat shipping, free over $300. Ships from Texas in 1 to 2 business days.`
      : undefined,
    robots: { index: false, follow: true },
  };
}

const FAQ: Array<[string, string]> = [
  [
    'How do I order?',
    'Pick a pack size, press Buy now, and finish on our secure checkout page. Guest checkout is the default; no account is needed.',
  ],
  [
    'When does it ship, and how is it sent?',
    'Orders placed before 2 pm Central on a business day leave Texas within 1 to 2 business days, tracked. The arrival range on this page is computed from that.',
  ],
  [
    'How do I match the report to my vial?',
    'Each vial label carries a lot number. The lot report for that number is published in the certificate library, linked below, and arrives in your shipping email.',
  ],
  [
    'What if something arrives wrong or damaged?',
    'Reply to your order email or write to support@meritsciences.com. We reship or refund; the shipping and returns page has the details.',
  ],
];

export default async function BuyPage({ params }: { params: { slug: string } }) {
  const lander = landerBySlug(params.slug);
  if (!lander) notFound();
  const product = await getProduct(lander.handle);
  if (!product || product.status !== 'active') notFound();

  const packs = (product.bundles && product.bundles.length ? product.bundles : deriveBundles(product.priceCents))
    .filter((b) => !/subscri/i.test(b.label))
    .map((b) => ({ label: b.label, vials: b.vials, priceCents: b.priceCents }));
  const arrival = arrivalWindow();
  const coaHref = product.lot.coaUrl || `${STORE}/coa`;
  const vialCount = packs[0]?.vials ?? 1;

  return (
    <>
      <LanderHeader />

      <main className="max-w-[1040px] mx-auto px-5 lg:px-10 pb-16">
        {/* First screen: what it is, what it costs, when it arrives, buy. */}
        <section className="pt-5 lg:pt-10 grid grid-cols-1 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] gap-8 lg:gap-16 items-start">
          <div>
            <Kicker>Research peptide · {product.format === 'lyophilized' ? 'lyophilized vial' : 'vial'}</Kicker>
            <h1
              className="mt-3 font-display font-extrabold tracking-[-0.04em] leading-[1.02] text-ink"
              style={{ fontSize: 'clamp(28px, 4.4vw, 52px)', textWrap: 'balance' }}
            >
              {lander.h1}
            </h1>
            <p className="mt-3 text-[15px] leading-[1.55] text-ink-soft max-w-[44ch]">{lander.contents}</p>
            <ul className="mt-4 hidden lg:flex flex-wrap gap-x-5 gap-y-1.5 text-[13.5px] text-ink-soft">
              <li>Ships from Texas in 1 to 2 business days</li>
              <li>Tracked to your door</li>
              <li>Lot report published per vial</li>
            </ul>
          </div>
          <div className="lg:rounded-2xl lg:border lg:border-ink/10 lg:bg-white lg:p-7">
            <BuyBox
              product={product}
              packs={packs}
              slug={lander.slug}
              freeShippingCents={FREE_SHIPPING_CENTS_THRESHOLD}
              flatShippingCents={FLAT_SHIPPING_CENTS}
              arrival={arrival}
            />
          </div>
        </section>

        {/* Second screen: the report, the specification, the policy. */}
        <section className="mt-14 lg:mt-24 grid grid-cols-1 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.4fr)] gap-8 lg:gap-16">
          <div>
            <Kicker>What you receive</Kicker>
            <h2 className="mt-3 font-display font-extrabold tracking-[-0.035em] leading-[1.02] text-ink" style={{ fontSize: 'clamp(26px, 3.6vw, 40px)' }}>
              The vial, the lot report, and a tracked box.
            </h2>
            <p className="mt-4 text-[15px] leading-[1.6] text-ink-soft max-w-[46ch]">
              Every lot is assayed by an independent laboratory before it is listed, and the report is public.{' '}
              <a href={coaHref} className="text-ink underline underline-offset-4 hover:text-cobalt">
                View the lot report
              </a>
              .
            </p>
          </div>
          <dl className="border-t border-ink/15 text-[14.5px]">
            {[
              ['Compound', lander.h1],
              ['Strength', product.vialSize],
              ['Form', product.format === 'lyophilized' ? 'Lyophilized powder, sealed vial' : 'Reconstituted, sealed vial'],
              ['Vials', `${vialCount} per single; 3-pack and 6-pack available`],
              ['Lot purity', product.lot.purity || 'Published per lot'],
              ['Storage', 'Keep sealed vials cold and out of light until use'],
              ['Intended use', 'For research use only. Not for human or veterinary use.'],
              ['Ships from', 'Texas, United States'],
              ['If it arrives wrong', 'We reship or refund.'],
            ].map(([k, v]) => (
              <div key={k} className="grid grid-cols-[120px_minmax(0,1fr)] gap-4 py-3 border-b border-ink/8">
                <dt className="text-ink-muted">{k}</dt>
                <dd className="text-ink">
                  {k === 'If it arrives wrong' ? (
                    <>
                      {v}{' '}
                      <Link href={`${STORE}/shipping`} className="underline underline-offset-4 text-ink-soft hover:text-cobalt">
                        Shipping and returns
                      </Link>
                    </>
                  ) : (
                    v
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        {/* Email, below the buy section, framed as order and lot updates. */}
        <section className="mt-14 lg:mt-20 rounded-2xl bg-white border border-ink/10 p-6 lg:p-10">
          <Kicker>Not ordering today?</Kicker>
          <p className="mt-3 text-[16px] leading-[1.55] text-ink max-w-[52ch]">
            Leave your email and we will send the lot reports as they publish, plus shipping notes for this product. Your first-order code comes with it.
          </p>
          <div className="mt-5">
            <LpEmailCapture source={`buy-${lander.slug}`} theme="light" label="Lot and shipping updates, first" buttonLabel="Send updates" />
          </div>
        </section>

        {/* FAQ: ordering, shipping, lot matching, returns. Nothing else. */}
        <section className="mt-14 lg:mt-20 grid grid-cols-1 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.4fr)] gap-6 lg:gap-16">
          <div>
            <Kicker>Before you order</Kicker>
            <h2 className="mt-3 font-display font-extrabold tracking-[-0.035em] leading-[1.02] text-ink" style={{ fontSize: 'clamp(26px, 3.6vw, 40px)' }}>
              Straight answers.
            </h2>
          </div>
          <div className="border-t border-ink/15">
            {FAQ.map(([q, a]) => (
              <details key={q} className="group border-b border-ink/8">
                <summary className="flex cursor-pointer list-none items-start justify-between gap-6 py-4 text-[16px] font-semibold tracking-[-0.01em] text-ink [&::-webkit-details-marker]:hidden">
                  {q}
                  <span aria-hidden="true" className="mt-1 shrink-0 font-mono text-[18px] leading-none text-ink-muted transition-transform group-open:rotate-45">+</span>
                </summary>
                <p className="pb-5 pr-8 max-w-[60ch] text-[14.5px] leading-[1.65] text-ink-soft">{a}</p>
              </details>
            ))}
          </div>
        </section>

        {lander.related && (
          <section className="mt-12 text-[15px] text-ink-soft">
            Looking at the blend instead?{' '}
            <Link href={`/buy/${lander.related.slug}`} className="text-ink underline underline-offset-4 hover:text-cobalt">
              {lander.related.label}
            </Link>
          </section>
        )}

        <p className="mt-12 text-[13px] text-ink-muted">
          Questions before you order: {' '}
          <a href="mailto:support@meritsciences.com" className="underline underline-offset-4 hover:text-ink">support@meritsciences.com</a>
          . Prices shown are the prices charged; {money(FLAT_SHIPPING_CENTS)} flat shipping is added at checkout under {money(FREE_SHIPPING_CENTS_THRESHOLD)}.
        </p>
      </main>

      <LanderFooter />
    </>
  );
}
