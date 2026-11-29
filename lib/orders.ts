/**
 * Order persistence + lookup helpers.
 *
 * - createOrderFromPayPal(): called by the webhook on
 *   PAYMENT.CAPTURE.COMPLETED. Reads the full PayPal order, normalizes
 *   buyer + shipping info, and writes Customer + Order + OrderLines.
 *   Idempotent on paypalCaptureId.
 *
 * - generateLookupToken(): creates a single-use 24h token for the
 *   customer to view their order without signing up.
 *
 * - trackingUrlFor(): given a carrier code + tracking number, returns
 *   the carrier's public tracking page.
 *
 * - issueOrderConfirmationEmail(): renders + sends the branded order
 *   confirmation. Safe to call even before Resend is wired (no-ops).
 */

import 'server-only';
import { orderReceipt, orderShipped } from './lifecycle-emails';
import { getMonographForHandle } from './monographs';
import { productImages } from './top-products';
import { randomBytes } from 'node:crypto';

/**
 * Which processor handled a payment, for human-readable timeline entries.
 *
 * Derived from the id because the columns are still named paypalOrderId /
 * paypalCaptureId for both processors — every consumer (admin, lookup,
 * attribution, commission ledger) keys off them, so Stripe reuses them rather
 * than forcing a migration (see lib/stripe.ts). Stripe ids carry an object
 * prefix; PayPal's are bare alphanumerics, so the prefix is an unambiguous
 * signal. Without this the admin timeline read "captured via PayPal webhook"
 * on Stripe orders.
 */
function processorLabel(processorId: string | null | undefined): 'Stripe' | 'PayPal' {
  return /^(pi|ch|py|txn|seti)_/.test(processorId ?? '') ? 'Stripe' : 'PayPal';
}
import { prisma } from '@/lib/db';
import { sendEmail } from '@/lib/email';
import { onFirstOrder } from '@/lib/practitioner-journey';
import { payUrlFor } from '@/lib/pay-link';
import {
  renderPaymentRequest,
  renderOrderConfirmation,
  renderOrderLookupLink,
  renderShipmentNotification,
  renderRefundIssued,
  renderOrderCanceled,
} from '@/lib/email-templates';

const LOOKUP_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || 'https://meritsciences.com').replace(/\/$/, '');
}

/**
 * Resolve a Product.imageUrl (or any imageUrl) to an absolute URL safe
 * for use inside a transactional email. Rules:
 *
 *   • Absolute (http/https) → returned as-is.
 *   • Site-relative ("/products/..." etc.) → prepended with siteUrl().
 *   • Empty / null / undefined → canonical placeholder webp at siteUrl().
 *
 * Most products now store relative `/products/sku-*.webp` paths after
 * the canonical-vial migration, so this function is the boundary that
 * converts them for email rendering.
 */
function absoluteImageUrl(url: string | null | undefined): string {
  const placeholder = `${siteUrl()}/products/placeholder-vial.webp`;
  if (!url) return placeholder;
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith('/')) return `${siteUrl()}${url}`;
  // Anything else (relative paths missing the leading slash, data: URIs,
  // etc.) — fall back to the placeholder rather than rendering a broken
  // <img>.
  return placeholder;
}

/* ─── Order event recorder (Shopify-style activity timeline) ─── */

/**
 * Append a row to the order's activity timeline. Every server action
 * that mutates an Order should call this so the order detail page
 * shows a chronological audit log.
 *
 * Never throws — recording is best-effort. If the DB write fails we
 * log + continue so the primary action (capture, ship, refund) still
 * succeeds for the operator.
 */
export async function recordOrderEvent(args: {
  orderId: string;
  kind:
    | 'ORDER_PLACED'
    | 'PAYMENT_CAPTURED'
    | 'CONFIRMATION_EMAIL_SENT'
    | 'ADMIN_NOTIFIED'
    | 'MARKED_PROCESSING'
    | 'LABEL_PURCHASED'
    | 'MARKED_SHIPPED'
    | 'SHIPMENT_EMAIL_SENT'
    | 'MARKED_DELIVERED'
    | 'MARKED_CANCELED'
    | 'REFUND_FULL'
    | 'REFUND_PARTIAL'
    | 'COMMISSION_CLAWED_BACK'
    | 'ADMIN_COMMENT'
    | 'EMAIL_FAILED';
  message: string;
  metadata?: Record<string, any>;
  actorEmail?: string | null;
}): Promise<void> {
  try {
    await prisma.orderEvent.create({
      data: {
        orderId: args.orderId,
        kind: args.kind,
        message: args.message,
        metadata: args.metadata ?? undefined,
        actorEmail: args.actorEmail ?? null,
      },
    });
  } catch (err) {
    console.error('[recordOrderEvent] failed to record', args.kind, err);
  }
}

/* ─── Carrier tracking URLs ─── */

export function normalizeCarrier(input: string): string {
  const v = input.trim().toLowerCase();
  if (/^usps/.test(v)) return 'usps';
  if (/^ups/.test(v)) return 'ups';
  if (/^fedex/.test(v) || /^fed ex/.test(v)) return 'fedex';
  if (/^dhl/.test(v)) return 'dhl';
  return v;
}

export function trackingUrlFor(carrier: string, trackingNumber: string): string | null {
  const c = normalizeCarrier(carrier);
  const t = encodeURIComponent(trackingNumber.trim());
  if (!t) return null;
  switch (c) {
    case 'usps':  return `https://tools.usps.com/go/TrackConfirmAction?tLabels=${t}`;
    case 'ups':   return `https://www.ups.com/track?tracknum=${t}`;
    case 'fedex': return `https://www.fedex.com/fedextrack/?trknbr=${t}`;
    case 'dhl':   return `https://www.dhl.com/us-en/home/tracking/tracking-express.html?submit=1&tracking-id=${t}`;
    default:      return null;
  }
}

/* ─── Lookup token ─── */

export async function generateLookupToken(orderId: string, email: string, requestIp?: string | null): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await prisma.orderLookupToken.create({
    data: {
      token,
      orderId,
      email: email.toLowerCase(),
      expiresAt: new Date(Date.now() + LOOKUP_TOKEN_TTL_MS),
      requestIp: requestIp ?? undefined,
    },
  });
  return token;
}

export function lookupUrlFor(orderId: string, token: string): string {
  return `${siteUrl()}/orders/${orderId}?token=${token}`;
}

/* ─── Pre-create Order at checkout time (card flow) ─── */
/**
 * Called from /api/paypal/create-order RIGHT after PayPal returns a
 * new order ID, BEFORE capture. We persist a PENDING_PAYMENT row with
 * all the buyer info typed on our form, because PayPal does NOT
 * include payer.email_address on the order response after Advanced
 * Card Fields capture — relying on the webhook to get buyer info
 * fails for card-flow orders.
 *
 * Idempotent on paypalOrderId.
 */
export async function preCreateOrder(args: {
  paypalOrderId: string;
  customerEmail: string;
  customerName: string;
  customerPhone?: string | null;
  shippingFullName: string;
  shippingLine1: string;
  shippingLine2?: string | null;
  shippingCity: string;
  shippingState: string;
  shippingZip: string;
  shippingCountry?: string;
  subtotalCents: number;
  shippingCents: number;
  discountCents: number;
  totalCents: number;
  discountCode?: string | null;
  affiliateId?: string | null;
  practitionerApplicationId?: string | null;
  lines: Array<{
    handle: string;
    title: string;
    bundleLabel: string;
    unitCents: number;
    qty: number;
  }>;
}): Promise<{ id: string }> {
  const email = args.customerEmail.toLowerCase();

  // find-or-create Customer first
  const customer = await prisma.customer.upsert({
    where: { email },
    update: { name: args.customerName, phone: args.customerPhone ?? undefined },
    create: { email, name: args.customerName, phone: args.customerPhone ?? null },
  });

  // Idempotent on paypalOrderId — if order already pre-created, return it
  const existing = await prisma.order.findUnique({
    where: { paypalOrderId: args.paypalOrderId },
    select: { id: true },
  });
  if (existing) return existing;

  const order = await prisma.order.create({
    data: {
      paypalOrderId: args.paypalOrderId,
      customerId: customer.id,
      customerEmail: email,
      customerName: args.customerName,
      status: 'PENDING_PAYMENT',
      subtotalCents: BigInt(args.subtotalCents),
      shippingCents: BigInt(args.shippingCents),
      discountCents: BigInt(args.discountCents),
      totalCents: BigInt(args.totalCents),
      discountCode: args.discountCode ?? null,
      affiliateId: args.affiliateId ?? null,
      practitionerApplicationId: args.practitionerApplicationId ?? null,
      shippingFullName: args.shippingFullName,
      shippingLine1: args.shippingLine1,
      shippingLine2: args.shippingLine2,
      shippingCity: args.shippingCity,
      shippingState: args.shippingState,
      shippingZip: args.shippingZip,
      shippingCountry: args.shippingCountry ?? 'US',
      shippingPhone: args.customerPhone,
      shippingEmail: email,
      ruoAttested: true,
      ruoAttestedAt: new Date(),
      lines: {
        create: args.lines.map((l) => ({
          handle: l.handle,
          title: l.title,
          bundleLabel: l.bundleLabel,
          unitCents: BigInt(l.unitCents),
          qty: l.qty,
        })),
      },
    },
    select: { id: true },
  });

  await recordOrderEvent({
    orderId: order.id,
    kind: 'ORDER_PLACED',
    message: `${args.customerName} placed this order via the storefront. Total ${(args.totalCents / 100).toFixed(2)}.`,
    metadata: {
      customer_email: email,
      total_cents: args.totalCents,
      line_count: args.lines.length,
      discount_code: args.discountCode ?? null,
    },
  });

  return order;
}

/* ─── Order creation from PayPal webhook ─── */

export type PayPalOrderShape = {
  id: string;
  status?: string;
  payer?: {
    email_address?: string;
    payer_id?: string;
    name?: { given_name?: string; surname?: string };
    phone?: { phone_number?: { national_number?: string } };
  };
  purchase_units?: Array<{
    custom_id?: string;
    amount?: {
      value?: string;
      breakdown?: {
        item_total?: { value?: string };
        shipping?: { value?: string };
        discount?: { value?: string };
      };
    };
    shipping?: {
      name?: { full_name?: string };
      address?: {
        address_line_1?: string;
        address_line_2?: string;
        admin_area_1?: string;
        admin_area_2?: string;
        postal_code?: string;
        country_code?: string;
      };
    };
    items?: Array<{
      name?: string;
      description?: string;
      quantity?: string;
      unit_amount?: { value?: string };
      sku?: string;
    }>;
    payments?: {
      captures?: Array<{
        id?: string;
        amount?: { value?: string };
      }>;
    };
  }>;
};

function dollarsToCents(s?: string): number {
  if (!s) return 0;
  const n = parseFloat(s);
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100);
}

/**
 * Persist an Order from a fully-retrieved PayPal Order object.
 * Idempotent: if an Order with the same paypalCaptureId already exists,
 * returns it unchanged.
 *
 * Returns { order, isNew } so the caller can fire the confirmation
 * email only on the first write (avoid duplicate sends on webhook retry).
 */
export async function createOrderFromPayPal(
  paypalOrder: PayPalOrderShape,
  attribution?: { affiliateId?: string | null; discountCode?: string | null },
): Promise<{ order: { id: string; paypalOrderId: string; paypalCaptureId: string | null }; isNew: boolean } | null> {
  const pu = paypalOrder.purchase_units?.[0];
  const capture = pu?.payments?.captures?.[0];
  if (!pu || !capture?.id) return null;

  const captureId = capture.id;
  const paypalOrderId = paypalOrder.id;

  // 1. Idempotency check by capture ID (webhook retry)
  const byCaptureId = await prisma.order.findUnique({
    where: { paypalCaptureId: captureId },
    select: { id: true, paypalOrderId: true, paypalCaptureId: true },
  });
  if (byCaptureId) {
    return { order: byCaptureId as any, isNew: false };
  }

  // 2. Card-flow path: Order was pre-created at /api/paypal/create-order
  //    time with full buyer info from our form. Find by paypalOrderId
  //    and PROMOTE it (PENDING_PAYMENT → PAID + record captureId).
  const preCreated = await prisma.order.findUnique({
    where: { paypalOrderId },
    select: { id: true, status: true },
  });
  if (preCreated) {
    const promoted = await prisma.order.update({
      where: { id: preCreated.id },
      data: {
        status: 'PAID',
        paypalCaptureId: captureId,
        paypalPayerId: paypalOrder.payer?.payer_id ?? null,
        paidAt: new Date(),
      },
      select: {
        id: true,
        paypalOrderId: true,
        paypalCaptureId: true,
        customerEmail: true,
        lines: { select: { title: true }, take: 1 },
      },
    });
    if (preCreated.status === 'PENDING_PAYMENT') {
      // A paid order closes any saved cart for this buyer, whichever
      // processor took the payment, so no recovery email chases a sale.
      import('@/lib/abandoned-cart')
        .then((m) => m.markCartsRecovered([promoted.customerEmail]))
        .catch(() => {});
      await recordOrderEvent({
        orderId: promoted.id,
        kind: 'PAYMENT_CAPTURED',
        message: `Payment captured via ${processorLabel(captureId)} webhook. Capture ID ${captureId}.`,
        metadata: {
          capture_id: captureId,
          source: 'webhook',
          processor: processorLabel(captureId).toLowerCase(),
        },
      });
      // Practitioner journey: if this email is in an ONBOARDING journey,
      // exit it and start RETENTION. No-op for non-practitioner buyers.
      await onFirstOrder({
        email: promoted.customerEmail,
        firstCompound: promoted.lines[0]?.title,
      }).catch((err) =>
        console.warn('[orders] onFirstOrder hook failed (non-fatal)', err),
      );
    }
    return { order: promoted as any, isNew: preCreated.status === 'PENDING_PAYMENT' };
  }

  // 3. Wallet-flow path (PayPal account / Apple Pay / Google Pay) —
  //    PayPal provides payer.email_address natively in these flows.
  //    Build the Order from the PayPal response.
  const email = (paypalOrder.payer?.email_address ?? '').toLowerCase();
  if (!email) return null;

  const givenName = paypalOrder.payer?.name?.given_name ?? '';
  const surname = paypalOrder.payer?.name?.surname ?? '';
  const payerName = [givenName, surname].filter(Boolean).join(' ').trim() ||
                    pu.shipping?.name?.full_name ||
                    email.split('@')[0];

  const phone = paypalOrder.payer?.phone?.phone_number?.national_number ?? null;

  // ── find-or-create Customer ──
  const customer = await prisma.customer.upsert({
    where: { email },
    update: {
      // Only update name if we have something stronger and current is generic
      name: payerName,
      phone: phone ?? undefined,
    },
    create: {
      email,
      name: payerName,
      phone,
    },
  });

  // ── Shipping address ──
  const shippingName = pu.shipping?.name?.full_name ?? payerName;
  const addr = pu.shipping?.address ?? {};
  const shippingLine1 = addr.address_line_1 ?? '';
  const shippingLine2 = addr.address_line_2 ?? null;
  const shippingCity = addr.admin_area_2 ?? '';
  const shippingState = addr.admin_area_1 ?? '';
  const shippingZip = addr.postal_code ?? '';
  const shippingCountry = addr.country_code ?? 'US';
  if (!shippingLine1 || !shippingCity || !shippingState || !shippingZip) {
    // Bad shipping address — bail and let admin investigate via PayPal
    console.warn('[orders] incomplete shipping address for order', paypalOrder.id);
    return null;
  }

  // ── Money ──
  const breakdown = pu.amount?.breakdown;
  const subtotalCents = dollarsToCents(breakdown?.item_total?.value);
  const shippingCents = dollarsToCents(breakdown?.shipping?.value);
  const discountCents = dollarsToCents(breakdown?.discount?.value);
  const totalCents = dollarsToCents(capture.amount?.value ?? pu.amount?.value);

  // ── Lines + money ──
  // Prefer the wallet draft saved at create-order time: it carries the real
  // cart lines (PayPal's capture response omits `items`) and the true money
  // breakdown (the capture response omits item_total/discount too). Without
  // it, a wallet order lands with 0 lines and $0 subtotal. Falls back to
  // PayPal's own items for older / edge orders that predate the draft.
  const draft = await prisma.walletOrderDraft
    .findUnique({ where: { paypalOrderId } })
    .catch(() => null);

  const items = pu.items ?? [];
  const orderLines: Array<{
    handle: string; title: string; bundleLabel: string; unitCents: bigint;
    qty: number; imageUrl: string | null;
  }> = draft
    ? (draft.lines as any[]).map((l) => ({
        handle: String(l.handle ?? ''),
        title: String(l.title ?? 'Item'),
        bundleLabel: String(l.bundleLabel ?? ''),
        unitCents: BigInt(Math.round(Number(l.unitCents) || 0)),
        qty: Math.max(1, Math.round(Number(l.qty) || 1)),
        imageUrl: typeof l.imageUrl === 'string' ? l.imageUrl : null,
      }))
    : items.map((it) => ({
        handle: it.sku ?? '',
        title: it.name ?? 'Item',
        bundleLabel: it.description ?? '',
        unitCents: BigInt(dollarsToCents(it.unit_amount?.value)),
        qty: parseInt(it.quantity ?? '1', 10) || 1,
        imageUrl: null,
      }));

  // Draft breakdown is authoritative when present; the total always trusts
  // the actual captured amount.
  const finalSubtotalCents = draft ? draft.subtotalCents : subtotalCents;
  const finalShippingCents = draft ? draft.shippingCents : shippingCents;
  const finalDiscountCents = draft ? draft.discountCents : discountCents;

  // ── Atomic write: Order + OrderLines ──
  const order = await prisma.order.create({
    data: {
      paypalOrderId: paypalOrder.id,
      paypalCaptureId: captureId,
      paypalPayerId: paypalOrder.payer?.payer_id ?? null,
      customerId: customer.id,
      customerEmail: email,
      customerName: payerName,
      status: 'PAID',
      subtotalCents: BigInt(finalSubtotalCents),
      shippingCents: BigInt(finalShippingCents),
      discountCents: BigInt(finalDiscountCents),
      totalCents: BigInt(totalCents),
      discountCode: draft?.discountCode ?? attribution?.discountCode ?? null,
      affiliateId: draft?.affiliateId ?? attribution?.affiliateId ?? null,
      shippingFullName: shippingName,
      shippingLine1,
      shippingLine2,
      shippingCity,
      shippingState,
      shippingZip,
      shippingCountry,
      shippingPhone: phone,
      shippingEmail: email,
      ruoAttested: true,
      ruoAttestedAt: new Date(),
      lines: { create: orderLines },
    },
    select: { id: true, paypalOrderId: true, paypalCaptureId: true },
  });

  // Draft consumed — drop it so the table doesn't grow. Idempotent: a later
  // re-run (e.g. a webhook, once re-enabled) returns early on the capture-id
  // check above, so it never needs the draft again.
  if (draft) {
    prisma.walletOrderDraft.delete({ where: { paypalOrderId } }).catch(() => {});
  }

  // Wallet-flow path skips preCreateOrder so we record both events here
  await recordOrderEvent({
    orderId: order.id,
    kind: 'ORDER_PLACED',
    message: `${payerName} placed this order via PayPal wallet. Total ${(totalCents / 100).toFixed(2)}.`,
    metadata: { customer_email: email, total_cents: totalCents, source: 'wallet' },
  });
  await recordOrderEvent({
    orderId: order.id,
    kind: 'PAYMENT_CAPTURED',
    message: `Payment captured via ${processorLabel(captureId)} webhook. Capture ID ${captureId}.`,
    metadata: {
      capture_id: captureId,
      source: 'webhook',
      processor: processorLabel(captureId).toLowerCase(),
    },
  });

  // Practitioner journey — same hook as the card-flow path. No-op for
  // non-practitioner buyers; transitions ONBOARDING → RETENTION for
  // practitioners placing their first order.
  await onFirstOrder({
    email,
    firstCompound: orderLines[0]?.title,
  }).catch((err) =>
    console.warn('[orders] onFirstOrder hook failed (non-fatal)', err),
  );

  return { order, isNew: true };
}

/* ─── Cross-sell product picker (used by transactional emails) ─── */

/**
 * Pull 3 active products from the catalog to render in the cross-sell
 * grid inside transactional emails. Excludes any handles already in
 * the buyer's order so we don't recommend what they already bought.
 *
 * Strategy is intentionally simple — pick by createdAt order — until
 * we have purchase signal to do something smarter (e.g. "people who
 * bought BPC-157 also bought TB-500"). When we add that, swap the
 * findMany() query here.
 */
export async function getCrossSellProducts(
  excludeHandles: string[] = [],
  limit = 3,
): Promise<import('./email-templates').CrossSellProduct[]> {
  try {
    const products = await prisma.product.findMany({
      where: {
        status: 'ACTIVE',
        // Only show products the customer can actually buy on the
        // public storefront. Clinic-gated SKUs would surprise buyers.
        channel: { in: ['RUA', 'BOTH'] },
        handle: { notIn: excludeHandles },
        // Skip accessories (no chemistry compound)
        NOT: { handle: 'bacteriostatic-water' },
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: {
        handle: true,
        title: true,
        oneLiner: true,
        priceCents: true,
        imageUrl: true,
      },
    });
    return products.map((p) => ({
      handle: p.handle,
      title: p.title,
      oneLiner: p.oneLiner.length > 60 ? p.oneLiner.slice(0, 57) + '...' : p.oneLiner,
      priceCents: p.priceCents,
      // Emails need ABSOLUTE URLs (relative paths don't render in inboxes).
      // Most products now store relative paths like /products/sku-*.webp,
      // so we always run them through absoluteImageUrl() to prepend the
      // site origin. Falls back to the canonical .webp placeholder when
      // the DB row has no imageUrl.
      imageUrl: absoluteImageUrl(p.imageUrl),
      url: `${siteUrl()}/products/${p.handle}`,
    }));
  } catch (err) {
    console.warn('[getCrossSellProducts] DB query failed, returning empty', err);
    return [];
  }
}

/* ─── Email triggers ─── */

/**
 * Returns the email send result so callers (server actions) can surface
 * Resend failures (e.g. "domain not verified") in the UI instead of
 * silently logging.
 */
/**
 * Emails a customer a self-serve pay link for a PENDING_PAYMENT order (created
 * by the admin as an invoice). One tap → the /pay/<token> page → PayPal →
 * order auto-promotes to PAID + receipt. Replaces sending a manual PayPal
 * invoice. Idempotent to call again (admin "resend" on the order page).
 */
export async function issuePaymentRequestEmail(
  orderId: string,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { lines: true },
  });
  if (!order) return { ok: false, error: 'Order not found' };

  const { subject, html, text } = renderPaymentRequest({
    customerName: order.customerName,
    orderRef: order.paypalOrderId,
    payUrl: payUrlFor(order.id),
    lines: order.lines.map((l) => ({
      title: l.title,
      bundleLabel: l.bundleLabel,
      qty: l.qty,
      unitCents: Number(l.unitCents),
      imageUrl: absoluteImageUrl(l.imageUrl),
    })),
    subtotalCents: Number(order.subtotalCents),
    shippingCents: Number(order.shippingCents),
    discountCents: Number(order.discountCents),
    discountCode: order.discountCode,
    totalCents: Number(order.totalCents),
  });

  const result = await sendEmail({
    to: order.customerEmail,
    subject,
    html,
    text,
    tags: [{ name: 'type', value: 'payment_request' }, { name: 'order_id', value: order.id }],
  });

  await recordOrderEvent({
    orderId,
    kind: result.ok ? 'CONFIRMATION_EMAIL_SENT' : 'EMAIL_FAILED',
    message: result.ok
      ? `Payment request (pay link) sent to ${order.customerEmail}.`
      : `Payment request email failed: ${result.error}`,
    metadata: result.ok ? { email_id: result.id, kind: 'payment_request' } : { error: result.error },
  });

  return result;
}

export async function issueOrderConfirmationEmail(
  orderId: string,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { lines: true },
  });
  if (!order) return { ok: false, error: 'Order not found' };

  // Generate a fresh lookup token for the receipt link
  const token = await generateLookupToken(order.id, order.customerEmail);
  const lookupUrl = lookupUrlFor(order.id, token);

  // Order lines do not store a picture; take the product's current one.
  const pictures = await productImages(order.lines.map((l) => l.handle));

  const { subject, html, text } = orderReceipt({
    firstName: order.customerName.split(/\s+/)[0] || 'there',
    orderRef: order.paypalOrderId,
    orderUrl: lookupUrl,
    lines: order.lines.map((l) => ({
      title: l.title,
      bundleLabel: l.bundleLabel,
      qty: l.qty,
      unitCents: Number(l.unitCents),
      imageUrl: l.imageUrl || pictures.get(l.handle) || null,
    })),
    subtotalCents: Number(order.subtotalCents),
    shippingCents: Number(order.shippingCents),
    discountCents: Number(order.discountCents),
    totalCents: Number(order.totalCents),
    discountCode: order.discountCode,
    shipTo: [
      order.shippingFullName,
      order.shippingLine1,
      order.shippingLine2 || '',
      `${order.shippingCity}, ${order.shippingState} ${order.shippingZip}`,
    ].filter(Boolean),
  });

  // Fire customer email + admin notification in parallel
  // Customer confirmation ONLY. The ops notification deliberately does not
  // ride along here any more: it used to, which meant the fulfillment team was
  // told only when the customer email path also ran, and the two sends raced
  // each other into Resend's rate limiter. It now has its own guaranteed path
  // in lib/ops-notify.ts, driven by fulfillment and backstopped by a sweep.
  const customerResult = await sendEmail({
    to: order.customerEmail,
    subject,
    html,
    text,
    tags: [
      { name: 'type', value: 'order_confirmation' },
      { name: 'order_id', value: order.id },
    ],
  });

  if (customerResult.ok) {
    await recordOrderEvent({
      orderId,
      kind: 'CONFIRMATION_EMAIL_SENT',
      message: `Order confirmation email sent to ${order.customerEmail}.`,
      metadata: { email_id: customerResult.id, to: order.customerEmail },
    });
  } else {
    await recordOrderEvent({
      orderId,
      kind: 'EMAIL_FAILED',
      message: `Confirmation email failed: ${customerResult.error}`,
      metadata: { to: order.customerEmail, error: customerResult.error },
    });
  }

  return customerResult;
}

export async function issueShipmentEmail(
  orderId: string,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { lines: { select: { handle: true } } },
  });
  if (!order) return { ok: false, error: 'Order not found' };
  if (!order.trackingNumber || !order.shippingCarrier) {
    return { ok: false, error: 'Missing tracking info — set carrier + tracking number first' };
  }

  const token = await generateLookupToken(order.id, order.customerEmail);
  const lookupUrl = lookupUrlFor(order.id, token);

  // The reference page for the first compound in the order that has one.
  const mono = order.lines.map((l) => getMonographForHandle(l.handle)).find(Boolean);
  const SITE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://meritsciences.com').replace(/\/$/, '');

  // The carrier is deliberately not passed: these emails never name it.
  const { subject, html, text } = orderShipped({
    firstName: order.customerName.split(/\s+/)[0] || 'there',
    orderRef: order.paypalOrderId,
    orderUrl: lookupUrl,
    trackingNumber: order.trackingNumber,
    trackingUrl: order.trackingUrl,
    expectedLabel: order.estimatedDeliveryAt
      ? order.estimatedDeliveryAt.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
      : null,
    compound: mono ? { title: `About ${mono.title}`, href: `${SITE}/library/${mono.slug}` } : null,
  });

  // Fire customer + admin in parallel
  const [customerResult] = await Promise.all([
    sendEmail({
      to: order.customerEmail,
      subject,
      html,
      text,
      tags: [
        { name: 'type', value: 'shipment' },
        { name: 'order_id', value: order.id },
      ],
    }),
    issueAdminOrderNotification(orderId, 'shipped').catch((err) => {
      console.error('[email] admin shipment notification failed', err);
    }),
  ]);

  if (customerResult.ok) {
    await recordOrderEvent({
      orderId,
      kind: 'SHIPMENT_EMAIL_SENT',
      message: `Shipment notification sent to ${order.customerEmail} (${order.shippingCarrier?.toUpperCase()} · ${order.trackingNumber}).`,
      metadata: {
        email_id: customerResult.id,
        carrier: order.shippingCarrier,
        tracking_number: order.trackingNumber,
      },
    });
  } else {
    await recordOrderEvent({
      orderId,
      kind: 'EMAIL_FAILED',
      message: `Shipment email failed: ${customerResult.error}`,
      metadata: { to: order.customerEmail, error: customerResult.error },
    });
  }

  return customerResult;
}

/* ─── Refund email (full or partial) ─── */

export async function issueRefundEmail(
  orderId: string,
  args: { refundCents: number; isFull: boolean; reason?: string | null },
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) return { ok: false, error: 'Order not found' };

  const token = await generateLookupToken(order.id, order.customerEmail);
  const lookupUrl = lookupUrlFor(order.id, token);

  const { subject, html, text } = renderRefundIssued({
    customerName: order.customerName,
    paypalOrderId: order.paypalOrderId,
    refundedCents: args.refundCents,
    totalCents: Number(order.totalCents),
    isFull: args.isFull,
    reason: args.reason ?? null,
    lookupUrl,
  });

  const result = await sendEmail({
    to: order.customerEmail,
    subject,
    html,
    text,
    tags: [
      { name: 'type', value: args.isFull ? 'refund_full' : 'refund_partial' },
      { name: 'order_id', value: order.id },
    ],
  });

  if (result.ok) {
    await recordOrderEvent({
      orderId,
      kind: 'CONFIRMATION_EMAIL_SENT',
      message: `Refund email sent to ${order.customerEmail} (${args.isFull ? 'full' : 'partial'}, $${(args.refundCents / 100).toFixed(2)}).`,
      metadata: { email_id: result.id, refund_cents: args.refundCents, kind: 'refund' },
    });
  } else {
    await recordOrderEvent({
      orderId,
      kind: 'EMAIL_FAILED',
      message: `Refund email failed: ${result.error}`,
      metadata: { to: order.customerEmail, error: result.error, kind: 'refund' },
    });
  }
  return result;
}

/* ─── Cancellation email ─── */

export async function issueCancellationEmail(
  orderId: string,
  args: { reason?: string | null; wasPaid: boolean },
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) return { ok: false, error: 'Order not found' };

  const token = await generateLookupToken(order.id, order.customerEmail);
  const lookupUrl = lookupUrlFor(order.id, token);

  const { subject, html, text } = renderOrderCanceled({
    customerName: order.customerName,
    paypalOrderId: order.paypalOrderId,
    reason: args.reason ?? null,
    wasPaid: args.wasPaid,
    lookupUrl,
  });

  const result = await sendEmail({
    to: order.customerEmail,
    subject,
    html,
    text,
    tags: [
      { name: 'type', value: 'order_canceled' },
      { name: 'order_id', value: order.id },
    ],
  });

  if (result.ok) {
    await recordOrderEvent({
      orderId,
      kind: 'CONFIRMATION_EMAIL_SENT',
      message: `Cancellation email sent to ${order.customerEmail}.`,
      metadata: { email_id: result.id, kind: 'cancellation' },
    });
  } else {
    await recordOrderEvent({
      orderId,
      kind: 'EMAIL_FAILED',
      message: `Cancellation email failed: ${result.error}`,
      metadata: { to: order.customerEmail, error: result.error, kind: 'cancellation' },
    });
  }
  return result;
}

/* ─── Admin notification ─── */

/**
 * Notify the operators (ADMIN_EMAILS) about an order event.
 * Kinds: 'new_order' (paid, ready to fulfill) | 'shipped' (label sent).
 * No-op if ADMIN_EMAILS is unset.
 */
export async function issueAdminOrderNotification(
  orderId: string,
  kind: 'new_order' | 'shipped',
): Promise<{ ok: true; id: string; to: string[] } | { ok: false; error: string }> {
  const admins = (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  if (admins.length === 0) {
    return { ok: false, error: 'ADMIN_EMAILS not configured' };
  }

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { lines: true },
  });
  if (!order) return { ok: false, error: 'Order not found' };

  const dollars = (cents: bigint | number) => {
    const n = typeof cents === 'bigint' ? Number(cents) : cents;
    return `$${(n / 100).toFixed(2)}`;
  };

  const lineRows = order.lines
    .map(
      (l) =>
        `<tr>
          <td style="padding:6px 0;border-bottom:1px solid #eee">
            <strong>${escapeHtml(l.title)}</strong><br/>
            <span style="color:#666;font-size:12px">${escapeHtml(l.bundleLabel || '')}${l.handle ? ` · <code>${escapeHtml(l.handle)}</code>` : ''}</span>
          </td>
          <td style="padding:6px 0;border-bottom:1px solid #eee;text-align:right">Qty ${l.qty}</td>
          <td style="padding:6px 0;border-bottom:1px solid #eee;text-align:right">${dollars(Number(l.unitCents) * l.qty)}</td>
        </tr>`,
    )
    .join('');

  const adminUrl = `${siteOrigin()}/admin/orders/${order.id}`;

  // Subject deliberately reads like internal mail, not a notification blast.
  // The previous form — "[Merit] New paid order · $29.98 · Name" — combined a
  // bracketed tag with a currency amount, which is a textbook promotional
  // pattern; these were landing in spam while the customer receipt did not.
  const subject =
    kind === 'new_order'
      ? `New order from ${order.customerName} (${dollars(order.totalCents)})`
      : `Shipped: ${order.customerName}`;

  const heading =
    kind === 'new_order' ? 'New paid order — ready to fulfill' : 'Order marked shipped';

  const trackingBlock =
    kind === 'shipped' && order.trackingNumber
      ? `<p style="margin:14px 0 6px;font-size:13px"><strong>Tracking</strong></p>
         <p style="margin:0;font-family:monospace;font-size:13px">${order.shippingCarrier?.toUpperCase()} · ${escapeHtml(order.trackingNumber)}</p>
         ${order.trackingUrl ? `<p style="margin:6px 0 0"><a href="${order.trackingUrl}" style="color:#1F4FD8">View carrier page →</a></p>` : ''}`
      : '';

  const html = `<!doctype html><html><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;background:#f6f3ec;margin:0;padding:24px">
    <div style="max-width:600px;margin:0 auto;background:#fff;padding:28px;border-radius:12px">
      <p style="margin:0 0 4px;color:#1F4FD8;font-weight:bold;font-size:11px;letter-spacing:.18em;text-transform:uppercase">— Merit Admin</p>
      <h1 style="margin:0 0 16px;color:#0f1419;font-size:20px;font-weight:900;letter-spacing:-.01em">${heading}</h1>
      <p style="margin:0 0 4px;font-size:13px"><strong>Customer:</strong> ${escapeHtml(order.customerName)} &lt;${escapeHtml(order.customerEmail)}&gt;</p>
      <p style="margin:0 0 4px;font-size:13px"><strong>PayPal order:</strong> <code>${escapeHtml(order.paypalOrderId)}</code></p>
      <p style="margin:0 0 12px;font-size:13px"><strong>Ship to:</strong> ${escapeHtml(order.shippingFullName)} · ${escapeHtml(order.shippingLine1)}${order.shippingLine2 ? ', ' + escapeHtml(order.shippingLine2) : ''}, ${escapeHtml(order.shippingCity)}, ${escapeHtml(order.shippingState)} ${escapeHtml(order.shippingZip)}</p>

      <table style="width:100%;border-collapse:collapse;font-size:13px;margin:14px 0">
        <thead><tr style="background:#f6f3ec"><th style="text-align:left;padding:6px 0">Item</th><th style="text-align:right;padding:6px 0">Qty</th><th style="text-align:right;padding:6px 0">Line</th></tr></thead>
        <tbody>${lineRows}</tbody>
      </table>
      <p style="margin:8px 0;font-size:13px;text-align:right"><strong>Total: ${dollars(order.totalCents)}</strong></p>

      ${trackingBlock}

      <p style="margin:20px 0 0">
        <a href="${adminUrl}" style="display:inline-block;background:#0f1419;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;font-size:12px;font-weight:bold;letter-spacing:.08em;text-transform:uppercase">Open in admin →</a>
      </p>
    </div>
  </body></html>`;

  const textParts = [
    heading,
    '',
    `Customer: ${order.customerName} <${order.customerEmail}>`,
    `PayPal order: ${order.paypalOrderId}`,
    `Ship to: ${order.shippingFullName}, ${order.shippingLine1}${order.shippingLine2 ? ', ' + order.shippingLine2 : ''}, ${order.shippingCity}, ${order.shippingState} ${order.shippingZip}`,
    '',
    ...order.lines.map((l) => `  · ${l.title} · Qty ${l.qty} · ${dollars(Number(l.unitCents) * l.qty)}`),
    '',
    `Total: ${dollars(order.totalCents)}`,
    kind === 'shipped' && order.trackingNumber ? `\nTracking: ${order.shippingCarrier?.toUpperCase()} ${order.trackingNumber}` : '',
    '',
    `Admin: ${adminUrl}`,
  ];

  // ONE MESSAGE PER RECIPIENT, not one message addressed to all three.
  //
  // A single email with several addresses in To: is a bulk signal to Gmail and
  // Workspace, and it was part of why these landed in spam while the 1:1
  // customer receipt did not. Sending individually also isolates recipients:
  // a bad mailbox on one domain can no longer affect delivery to the others,
  // and a bounce is attributable to one address instead of the whole send.
  //
  // Sequential with a gap, because a burst of three would be the exact thing
  // that trips Resend's rate limiter.
  const delivered: string[] = [];
  const failures: string[] = [];

  for (const admin of admins) {
    const result = await sendEmail({
      to: admin,
      subject,
      html,
      text: textParts.join('\n'),
      tags: [
        { name: 'type', value: kind === 'new_order' ? 'admin_new_order' : 'admin_shipped' },
        { name: 'order_id', value: order.id },
      ],
    });
    if (result.ok) delivered.push(admin);
    else failures.push(`${admin}: ${result.error}`);
    if (admins.length > 1) await new Promise((r) => setTimeout(r, 600));
  }

  // Partial success counts as success — the team was reached. Recording WHO
  // was reached is what makes "the ops email didn't arrive" distinguishable
  // from "it went to an address nobody reads".
  if (delivered.length > 0) {
    if (failures.length > 0) {
      console.error(`[email] ops notification partially failed — ${failures.join('; ')}`);
    }
    return { ok: true, id: `ops_${order.id}`, to: delivered };
  }
  return { ok: false, error: failures.join('; ') || 'No admin recipients' };
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function siteOrigin(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || 'https://meritsciences.com').replace(/\/$/, '');
}

export async function issueOrderLookupEmail(
  email: string,
  paypalOrderId: string,
  requestIp?: string | null,
): Promise<{ ok: true } | { ok: false; reason: 'not_found' | 'send_failed' }> {
  const order = await prisma.order.findUnique({
    where: { paypalOrderId },
    select: { id: true, paypalOrderId: true, customerEmail: true },
  });
  // SECURITY: don't leak whether the order exists for non-matching emails.
  // Always return ok:true to the client, but only actually send if it
  // matches.
  if (!order || order.customerEmail !== email.toLowerCase()) {
    return { ok: false, reason: 'not_found' };
  }

  const token = await generateLookupToken(order.id, email, requestIp);
  const lookupUrl = lookupUrlFor(order.id, token);

  const { subject, html, text } = renderOrderLookupLink({
    email,
    paypalOrderId: order.paypalOrderId,
    lookupUrl,
  });

  const res = await sendEmail({
    to: email,
    subject,
    html,
    text,
    tags: [
      { name: 'type', value: 'order_lookup' },
      { name: 'order_id', value: order.id },
    ],
  });

  return res.ok ? { ok: true } : { ok: false, reason: 'send_failed' };
}
