import 'server-only';
import { prisma } from './db';
import type { LineupProduct } from './lifecycle-emails';

const isSupply = (title: string) => /bacteriostatic/i.test(title);

function toLineup(p: { handle: string; title: string; vialSize: string; priceCents: number; imageUrl: string | null }): LineupProduct {
  return { title: [p.title, p.vialSize].filter(Boolean).join(' '), priceCents: p.priceCents, handle: p.handle, imageUrl: p.imageUrl };
}

const SELECT = { handle: true, title: true, vialSize: true, priceCents: true, imageUrl: true } as const;

/** The products ordered most over the last 60 days, live from the store. Supplies left out. */
export async function topProducts(limit = 4): Promise<LineupProduct[]> {
  const since = new Date(Date.now() - 60 * 24 * 3600 * 1000);
  const rows = await prisma.orderLine.groupBy({
    by: ['handle'],
    where: { order: { createdAt: { gte: since }, status: { not: 'PENDING_PAYMENT' } } },
    _sum: { qty: true },
    orderBy: { _sum: { qty: 'desc' } },
    take: 20,
  });
  const products = await prisma.product.findMany({ where: { handle: { in: rows.map((r) => r.handle) }, status: 'ACTIVE' }, select: SELECT });
  const by = new Map(products.map((p) => [p.handle, p]));
  const out: LineupProduct[] = [];
  for (const r of rows) {
    const p = by.get(r.handle);
    if (!p || isSupply(p.title)) continue;
    out.push(toLineup(p));
    if (out.length === limit) break;
  }
  return out;
}

/** One active product as a lineup card, or null. */
export async function lineupProduct(handle: string): Promise<LineupProduct | null> {
  const p = await prisma.product.findFirst({ where: { handle, status: 'ACTIVE' }, select: SELECT });
  return p ? toLineup(p) : null;
}

/** What buyers of `handle` most often have in the same order, leaving out what this buyer already ordered. */
export async function orderedWith(handle: string, exclude: string[], limit = 2): Promise<LineupProduct[]> {
  const rows = await prisma.orderLine.groupBy({
    by: ['handle'],
    where: {
      handle: { notIn: [...exclude, handle] },
      order: { status: { not: 'PENDING_PAYMENT' }, lines: { some: { handle } } },
    },
    _count: { handle: true },
    orderBy: { _count: { handle: 'desc' } },
    take: 12,
  });
  const products = await prisma.product.findMany({ where: { handle: { in: rows.map((r) => r.handle) }, status: 'ACTIVE' }, select: SELECT });
  const by = new Map(products.map((p) => [p.handle, p]));
  const out: LineupProduct[] = [];
  for (const r of rows) {
    const p = by.get(r.handle);
    if (!p || isSupply(p.title)) continue;
    out.push(toLineup(p));
    if (out.length === limit) break;
  }
  return out;
}

/** The current picture for each product handle. Order lines do not store one. Never throws. */
export async function productImages(handles: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  try {
    const rows = await prisma.product.findMany({ where: { handle: { in: [...new Set(handles)] } }, select: { handle: true, imageUrl: true } });
    for (const r of rows) if (r.imageUrl) out.set(r.handle, r.imageUrl);
  } catch {
    /* the email shows a plain tile instead */
  }
  return out;
}
