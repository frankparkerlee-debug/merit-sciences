import Link from 'next/link';
import { getProduct } from '@/lib/catalog';
import { FREE_SHIPPING_CENTS_THRESHOLD, FLAT_SHIPPING_CENTS } from '@/lib/checkout-pricing';
import { deriveBundles, money } from '@/lib/product-types';
import { LpEmailCapture } from '@/components/lp/LpEmailCapture';
import { LANDERS } from '../buy/landers';
import { arrivalWindow } from '../lib/arrival';
import { LanderHeader, LanderFooter, Kicker } from '../lib/LanderFrame';

/**
 * Category landing page for the paid-search test: the six test products with
 * their prices on the tiles, each tile leading to its own /buy page. This is
 * the controlled retry of the earlier homepage landing; the difference is
 * that prices, arrival and shipping are on the first screen.
 */

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Research Peptides, Lot-Tested, Ships in 1 to 2 Business Days',
  description:
    'Research peptides with the price and arrival date shown up front. $9.99 flat shipping, free over $300. Ships from Texas in 1 to 2 business days, tracked.',
  robots: { index: false, follow: true },
};

export default async function ResearchPeptidesPage() {
  const arrival = arrivalWindow();
  const products = (await Promise.all(LANDERS.map(async (l) => ({ lander: l, product: await getProduct(l.handle) })))).filter(
    (x) => x.product && x.product.status === 'active',
  );

  return (
    <>
      <LanderHeader />
      <main className="max-w-[1040px] mx-auto px-5 lg:px-10 pb-16">
        <section className="pt-5 lg:pt-10">
          <Kicker>Research peptides · United States</Kicker>
          <h1
            className="mt-3 font-display font-extrabold tracking-[-0.04em] leading-[1.02] text-ink max-w-[18ch]"
            style={{ fontSize: 'clamp(28px, 4.6vw, 54px)', textWrap: 'balance' }}
          >
            Research Peptides, Lot-Tested, Ships in 1 to 2 Business Days
          </h1>
          <dl className="mt-4 flex flex-wrap gap-x-6 gap-y-1.5 text-[14px] text-ink-soft">
            <div>
              <dt className="inline text-ink-muted">Shipping </dt>
              <dd className="inline">{money(FLAT_SHIPPING_CENTS)} flat, free over {money(FREE_SHIPPING_CENTS_THRESHOLD)}</dd>
            </div>
            <div>
              <dt className="inline text-ink-muted">Arrives </dt>
              <dd className="inline text-ink font-semibold">{arrival.from} to {arrival.to}</dd>
            </div>
          </dl>
        </section>

        <section className="mt-7 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {products.map(({ lander, product }) => {
            const p = product!;
            const packs = (p.bundles && p.bundles.length ? p.bundles : deriveBundles(p.priceCents)).filter((b) => !/subscri/i.test(b.label));
            const six = packs.find((b) => b.vials === 6);
            const fromPerVial = six ? Math.round(six.priceCents / six.vials) : p.priceCents;
            return (
              <Link
                key={lander.slug}
                href={`/buy/${lander.slug}`}
                className="group rounded-2xl border border-ink/10 bg-white p-5 flex flex-col justify-between min-h-[150px] transition hover:border-ink/40"
              >
                <div>
                  <p className="font-display font-bold tracking-[-0.02em] text-[17px] leading-[1.2] text-ink">{lander.h1}</p>
                  <p className="mt-1.5 text-[13px] text-ink-soft">{lander.contents}</p>
                </div>
                <div className="mt-4 flex items-end justify-between gap-3">
                  <div>
                    <p className="font-display font-extrabold text-[22px] leading-none text-ink">{money(p.priceCents)}</p>
                    <p className="mt-1 text-[12px] text-ink-muted">from {money(fromPerVial)} per vial in packs</p>
                  </div>
                  <span className="text-[13px] font-semibold text-ink group-hover:text-cobalt">Buy now</span>
                </div>
              </Link>
            );
          })}
        </section>

        <section className="mt-10 grid grid-cols-1 sm:grid-cols-3 gap-4 text-[14px] text-ink-soft">
          <p><span className="text-ink font-semibold">Price shown is the price charged.</span> Shipping is {money(FLAT_SHIPPING_CENTS)} flat and free over {money(FREE_SHIPPING_CENTS_THRESHOLD)}.</p>
          <p><span className="text-ink font-semibold">Ships from Texas</span> within 1 to 2 business days, tracked to your door.</p>
          <p><span className="text-ink font-semibold">Every lot is assayed</span> by an independent laboratory and the report is published.</p>
        </section>

        <section className="mt-14 rounded-2xl bg-white border border-ink/10 p-6 lg:p-10">
          <Kicker>Not ordering today?</Kicker>
          <p className="mt-3 text-[16px] leading-[1.55] text-ink max-w-[52ch]">
            Leave your email and we will send lot reports as they publish and shipping notes. Your first-order code comes with it.
          </p>
          <div className="mt-5">
            <LpEmailCapture source="research-peptides" theme="light" label="Lot and shipping updates, first" buttonLabel="Send updates" />
          </div>
        </section>
      </main>
      <LanderFooter />
    </>
  );
}
