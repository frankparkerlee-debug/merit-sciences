/**
 * Renders every lifecycle email with sample data to JSON on stdout.
 * Usage: node scripts/preview-lifecycle-emails.js > emails.json
 */
require('sucrase/register/ts');
const E = require('../lib/lifecycle-emails.ts');

const unsub = 'https://meritsciences.com/unsubscribe?e=sample&t=sample';
const signup = { code: 'WELCOME15', unsubscribeUrl: unsub };
const products = [
  { title: 'RT3 30 mg', priceCents: 16999, handle: 'rt3', imageUrl: '/products/sku-rt3.webp' },
  { title: 'Klow 80 mg', priceCents: 17499, handle: 'bpc157-ghk-cu-50-tb500-kpv-klow-80mg', imageUrl: '/products/sku-bpc157-ghk-cu-50-tb500-kpv-klow-80mg.webp' },
  { title: 'Tesamorelin 20 mg', priceCents: 14999, handle: 'tesamorelin-20mg', imageUrl: '/products/sku-tesamorelin-20mg.webp' },
  { title: 'TZ2 30 mg', priceCents: 14999, handle: 'tz2', imageUrl: '/products/sku-tz2.webp' },
];
const cart = {
  lines: [
    { title: 'RT3 30 mg', bundleLabel: 'Single', qty: 1, unitCents: 16999, imageUrl: '/products/sku-rt3.webp', report: { purity: '99.6%', batchLabel: 'October 2026 batch', href: 'https://meritsciences.com/coa' } },
    { title: 'Tesamorelin 20 mg', bundleLabel: 'Single', qty: 1, unitCents: 14999, imageUrl: '/products/sku-tesamorelin-20mg.webp', report: { purity: '99.3%', batchLabel: 'September 2026 batch', href: 'https://meritsciences.com/coa' } },
  ],
  subtotalCents: 31998,
  recoverUrl: 'https://meritsciences.com/cart/recover/sample',
  offer: { code: 'WELCOME15', pct: 15, kind: 'welcome', savingsCents: 4800 },
  unsubscribeUrl: unsub,
};
const smallCart = { ...cart, lines: [cart.lines[0]], subtotalCents: 16999, // one item, below the free-shipping line
  offer: { code: 'BLACKFRIDAY', pct: 30, kind: 'sale', endsLabel: 'Friday, December 4', savingsCents: 5100 } };
const stacks = [
  { name: 'The Recovery Stack', contents: 'Wolverine 20 mg + GHK-Cu', priceCents: 16649, wasCents: 18498, slug: 'recovery-stack', imageUrl: '/products/sku-bpc-10mg-tb-10mg-wolverine-20mg.webp' },
  { name: 'The Cellular Stack', contents: 'NAD+ 500 mg + MOTS-c + GHK-Cu', priceCents: 21999, wasCents: 24997, slug: 'cellular-stack', imageUrl: '/products/sku-nad-500mg.webp' },
];
const lanes = [
  { label: 'Weight and GLP-1s', sub: 'RT3, TZ2 and the rest of the class', href: 'https://meritsciences.com/enroll?seq=cat-incretin' },
  { label: 'NAD+ and longevity', sub: 'Cellular-energy pathways', href: 'https://meritsciences.com/enroll?seq=cat-cellular' },
  { label: 'Growth-hormone axis', sub: 'Secretagogues and IGF-1', href: 'https://meritsciences.com/enroll?seq=cat-gh-axis' },
  { label: 'Tissue repair', sub: 'BPC-157, GHK-Cu and blends', href: 'https://meritsciences.com/enroll?seq=cat-repair' },
  { label: 'Neuropeptides', sub: 'Selank and Semax', href: 'https://meritsciences.com/enroll?seq=cat-neuro' },
];
const sample = { title: 'RT3 30 mg', imageUrl: '/products/sku-rt3.webp', purity: '99.6%', batchLabel: 'October 2026 batch', href: 'https://meritsciences.com/coa' };
const order = {
  firstName: 'Taylor',
  primaryProductTitle: 'RT3 30 mg',
  productImageUrl: '/products/sku-rt3.webp',
  otherItemCount: 1,
  orderUrl: 'https://meritsciences.com/orders/sample',
  reorderUrl: 'https://meritsciences.com/reorder/sample',
  unsubscribeUrl: unsub,
};

const sale = { code: 'BLACKFRIDAY', pct: 30, endsLabel: 'Friday, December 4', products, unsubscribeUrl: unsub };

const out = [
  ['signup', 'signup-1', 'Right away', E.signupWelcome(signup)],
  ['signup', 'signup-2', 'Day 2', E.signupPricing({ ...signup, product: products[0] })],
  ['signup', 'signup-3', 'Day 5', E.signupWhatArrives(signup)],
  ['signup', 'signup-4', 'Day 9', E.signupMostOrdered({ ...signup, products })],
  ['signup', 'signup-5', 'Day 14', E.signupLastNote(signup)],
  ['nurture', 'nurture-1', 'Day 21', E.nurtureReliable({ ...signup, record: { ordersShipped: 470, shippedFastIn10: 9, repeatIn10: 4 } })],
  ['nurture', 'nurture-2', 'Day 28', E.nurturePick({ ...signup, lanes })],
  ['cart', 'cart-1', '1 hour', E.cartSaved(cart)],
  ['cart', 'cart-2', '24 hours', E.cartNext(cart)],
  ['cart', 'cart-3', '3 days', E.cartLastNote(cart)],
  ['cart', 'cart-1-sale', '1 hour, during a sale', E.cartSaved(smallCart)],
  ['cart', 'cart-3-sale', '3 days, during a sale', E.cartLastNote(smallCart)],
  ['theorder', 'the-order-1', 'The moment it is paid', E.orderReceipt({ firstName: 'Taylor', orderRef: 'MS-10482', orderUrl: order.orderUrl, lines: cart.lines, subtotalCents: 31998, discountCents: 4800, discountCode: 'WELCOME15', shippingCents: 999, totalCents: 28197, shipTo: ['Taylor Sample', '1234 Research Park Dr', 'Dallas, TX 75201'] })],
  ['theorder', 'the-order-2', 'When the label prints', E.orderShipped({ firstName: 'Taylor', orderRef: 'MS-10482', orderUrl: order.orderUrl, trackingNumber: '4208 1750 9361 2200 5547', trackingUrl: order.orderUrl, expectedLabel: 'Thursday, December 3', compound: { title: 'About RT3', href: 'https://meritsciences.com/library/rt3' } })],
  ['theorder', 'the-order-3', 'On delivery', E.orderDelivered({ ...order, confirmed: true, loyalty: { code: 'THANKS-K7M2QP', pct: 10, endsLabel: 'Thursday, January 28' } })],
  ['order', 'order-2', 'Day 20 after the order', E.orderReorder({ ...order, pack: products[0], loyalty: { code: 'THANKS-K7M2QP', pct: 10, endsLabel: 'Thursday, January 28' } })],
  ['order', 'order-3', 'Day 42, if no reorder', E.orderPairs({ ...order, pairs: [products[2], products[1]] })],
  ['order', 'order-4', 'Day 60, if no reorder', E.orderReady(order)],
  ['order', 'order-5', 'Day 90, if no reorder', E.orderLastNote(order)],
  ['sale', 'sale-1', 'Fri Nov 27', E.saleLaunch(sale)],
  ['sale', 'sale-2', 'Mon Nov 30', E.saleReminder(sale)],
  ['sale', 'sale-3', 'Wed Dec 2', E.saleFavorites(sale)],
  ['sale', 'sale-4', 'Fri Dec 4', E.saleLastDay(sale)],
].map(([seq, key, when, r]) => ({ seq, key, when, subject: r.subject, preheader: r.preheader, html: r.html, text: r.text }));
process.stdout.write(JSON.stringify(out));
