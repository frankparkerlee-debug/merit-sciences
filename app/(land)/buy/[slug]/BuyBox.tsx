'use client';

import { useEffect, useState } from 'react';
import { useCart } from '@/lib/cart';
import { money, productDisplayName, type Product } from '@/lib/product-types';
import { track, trackAddToCart, trackViewContent } from '@/lib/analytics';
import { WELCOME_CODE, WELCOME_PCT, isReferredVisitor } from '@/lib/welcome-offer';
import { StickyCta } from '../../lp-shop/StickyCta';

type Pack = { label: string; vials: number; priceCents: number };

type Props = {
  product: Product;
  packs: Pack[];
  slug: string;
  freeShippingCents: number;
  flatShippingCents: number;
  arrival: { from: string; to: string };
};

/**
 * The buy box for a paid-search lander. One job: pick a pack, add it, go to
 * checkout. The cart store and the /checkout handoff are the store's own, so
 * the click id that gtag wrote on this origin rides to the checkout domain
 * exactly as it does from the cart drawer.
 */
export function BuyBox({ product, packs, slug, freeShippingCents, flatShippingCents, arrival }: Props) {
  const add = useCart((s) => s.add);
  const [idx, setIdx] = useState(0);
  const [going, setGoing] = useState(false);
  // An affiliate's visitor gets the affiliate's code at checkout, never the
  // welcome offer, so the line promising it is not shown to them.
  const [referred, setReferred] = useState(false);
  useEffect(() => { setReferred(isReferredVisitor()); }, []);
  const selected = packs[idx] ?? packs[0];
  const perVial = selected.vials > 0 ? Math.round(selected.priceCents / selected.vials) : selected.priceCents;
  const single = packs[0];
  const saveCents = single && selected.vials > 1 ? single.priceCents * selected.vials - selected.priceCents : 0;
  const freeShip = selected.priceCents >= freeShippingCents;
  const name = productDisplayName(product);

  useEffect(() => {
    trackViewContent({ value: product.priceCents / 100, handle: product.handle, name: product.title, surface: `buy-${slug}` });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product.handle]);

  function buy() {
    if (going) return;
    setGoing(true);
    add({ handle: product.handle, title: name, bundleLabel: selected.label, unitCents: selected.priceCents, imageUrl: product.imageUrl }, 1);
    trackAddToCart({
      value: selected.priceCents / 100,
      handle: product.handle,
      name: product.title,
      bundle: selected.label,
      qty: 1,
      source: `buy-${slug}`,
    });
    track('lander_checkout_click', { slug, bundle: selected.label, value_usd: selected.priceCents / 100 });
    // Same navigation the cart drawer uses; the checkout bridge builds the
    // cross-domain handoff from the cart store.
    window.setTimeout(() => {
      window.location.href = '/checkout';
    }, 150);
  }

  const button = (
    <button
      type="button"
      onClick={buy}
      disabled={going}
      className="w-full inline-flex items-center justify-between rounded-full bg-ink text-white pl-6 pr-5 py-4 text-[16px] font-semibold tracking-[-0.01em] transition-colors hover:bg-cobalt disabled:opacity-70 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-cobalt"
    >
      <span>{going ? 'Opening checkout' : 'Buy now'}</span>
      <span className="font-display font-bold">{money(selected.priceCents)}</span>
    </button>
  );

  return (
    <>
      <div className="mt-6">
        <div className="flex items-baseline justify-between gap-4">
          <p className="font-display font-extrabold tracking-[-0.03em] text-[34px] leading-none text-ink">{money(selected.priceCents)}</p>
          <p className="text-[13px] text-ink-soft">
            {selected.vials > 1 ? `${money(perVial)} per vial` : 'one vial'}
          </p>
        </div>

        <div role="radiogroup" aria-label="Pack size" className="mt-4 grid grid-cols-3 gap-2">
          {packs.map((p, i) => {
            const active = i === idx;
            const pv = p.vials > 0 ? Math.round(p.priceCents / p.vials) : p.priceCents;
            return (
              <button
                key={p.label}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => {
                  setIdx(i);
                  track('pack_selected', { handle: product.handle, name: product.title, bundle: p.label, vials: p.vials, value_usd: p.priceCents / 100, surface: `buy-${slug}` });
                }}
                className={`rounded-xl border-2 px-3 py-2.5 text-left transition ${
                  active ? 'border-cobalt bg-cobalt/5' : 'border-ink/12 bg-white hover:border-ink/35'
                }`}
              >
                <p className="text-[12px] font-bold text-ink">{p.label}</p>
                <p className="text-[12px] text-ink-soft mt-0.5">{money(pv)}{p.vials > 1 ? ' / vial' : ''}</p>
              </button>
            );
          })}
        </div>

        <dl className="mt-4 space-y-1.5 text-[14px] leading-[1.5] text-ink-soft">
          <div className="flex gap-2">
            <dt className="w-[82px] shrink-0 text-ink-muted">Shipping</dt>
            <dd>
              {freeShip ? (
                <span className="text-ink font-semibold">Free on this pack</span>
              ) : (
                <>
                  {money(flatShippingCents)} flat, free over {money(freeShippingCents)}
                </>
              )}
            </dd>
          </div>
          <div className="flex gap-2">
            <dt className="w-[82px] shrink-0 text-ink-muted">Arrives</dt>
            <dd>
              <span className="text-ink font-semibold">{arrival.from} to {arrival.to}</span> if you order today
            </dd>
          </div>
          {saveCents > 0 && (
            <div className="flex gap-2">
              <dt className="w-[82px] shrink-0 text-ink-muted">Pack</dt>
              <dd>Saves {money(saveCents)} against single vials</dd>
            </div>
          )}
        </dl>

        <div id="buy-cta" className="mt-5">
          {button}
        </div>
        <p className="mt-2.5 text-[12px] text-ink-muted">Visa, Mastercard, American Express, Discover, PayPal. Secure checkout.</p>
        {!referred && (
          <p className="mt-1 text-[13px] text-ink-soft">
            <span className="font-mono text-ink">{WELCOME_CODE}</span>: {WELCOME_PCT}% off your first order, applied at checkout.
          </p>
        )}
      </div>

      <StickyCta sentinelId="buy-cta">
        <div className="max-w-[1040px] mx-auto">{button}</div>
      </StickyCta>
    </>
  );
}
