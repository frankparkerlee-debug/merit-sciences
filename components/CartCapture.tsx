'use client';

import { useEffect, useRef } from 'react';
import { useCart, type CartLine } from '@/lib/cart';

/**
 * Saves the cart of a visitor whose email we already have (they signed up
 * through the popup on this browser), so the cart emails can reach someone
 * who adds to cart and leaves before checkout. Checkout still saves the cart
 * of anyone who types an email there; this covers the step before it.
 *
 * It only ever saves a cart the visitor changed in this browser since we
 * last looked. A cart that was simply still sitting here is left alone:
 * checkout happens on another domain, so this browser's cart can outlive a
 * purchase, and re-saving it would send cart emails to someone who bought.
 */

const EMAIL_KEY = 'merit_known_email';
const SEEN_KEY = 'merit_cart_seen';
const EVENT = 'merit:known-email';

/** Call when a visitor gives their email on this site. */
export function rememberEmail(email: string): void {
  try {
    localStorage.setItem(EMAIL_KEY, email.trim().toLowerCase());
    window.dispatchEvent(new Event(EVENT));
  } catch {
    /* private mode: nothing to remember */
  }
}

function knownEmail(): string | null {
  try {
    const e = localStorage.getItem(EMAIL_KEY);
    return e && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) ? e : null;
  } catch {
    return null;
  }
}

const signature = (lines: CartLine[]) =>
  lines
    .map((l) => `${l.handle}|${l.bundleLabel}|${l.qty}`)
    .sort()
    .join(',');

function post(email: string, lines: CartLine[]): void {
  fetch('/api/abandoned-cart', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(lines.length ? { email, lines, source: 'cart' } : { email, cleared: true }),
    keepalive: true,
  }).catch(() => {});
}

export function CartCapture() {
  const lines = useCart((s) => s.lines);
  const ready = useRef(false);

  // Save when the cart changes.
  useEffect(() => {
    if (!useCart.persist.hasHydrated()) return;
    const sig = signature(lines);
    let seen: string | null = null;
    try {
      seen = localStorage.getItem(SEEN_KEY);
    } catch {
      return;
    }
    // First look at this browser's cart: note it, save nothing.
    if (!ready.current && seen === null) {
      ready.current = true;
      try {
        localStorage.setItem(SEEN_KEY, sig);
      } catch {
        /* ignore */
      }
      return;
    }
    ready.current = true;
    if (sig === seen) return;
    // Wait for the shopper to stop adding things before saving.
    const t = setTimeout(() => {
      try {
        localStorage.setItem(SEEN_KEY, sig);
      } catch {
        /* ignore */
      }
      const email = knownEmail();
      if (email) post(email, lines);
    }, 6000);
    return () => clearTimeout(t);
  }, [lines]);

  // Someone who signs up with things already in the cart: save it then.
  useEffect(() => {
    const onKnown = () => {
      const email = knownEmail();
      const current = useCart.getState().lines;
      if (email && current.length) {
        try {
          localStorage.setItem(SEEN_KEY, signature(current));
        } catch {
          /* ignore */
        }
        post(email, current);
      }
    };
    window.addEventListener(EVENT, onKnown);
    return () => window.removeEventListener(EVENT, onKnown);
  }, []);

  return null;
}
