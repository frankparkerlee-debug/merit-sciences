/**
 * Shell and parts for Merit's consumer emails (lib/lifecycle-emails.ts):
 * new signup, abandoned cart, post-purchase, and sale campaigns.
 *
 * Every email opens on a color panel that carries the headline as live text
 * and the main button, so both are on a phone's first screen and still read
 * with images off or in dark mode. Under it sits one wide picture
 * (public/brand/email/strip-*.jpg, Merit's own imagery, no text in it), then
 * the body in one of four color registers:
 *
 *   signup  cobalt      cart   orange
 *   order   orange      promo  black with electric blue
 *
 * Table layout and inline styles throughout. No 'server-only' import on
 * purpose: this is pure string building and the preview script loads it in Node.
 */

const SANS = "'Helvetica Neue',Helvetica,Arial,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif";
/** Headlines: Inter Tight where the mail client loads web fonts (Apple Mail), Helvetica elsewhere. */
const DISPLAY = `'Inter Tight',${SANS}`;
const MONO = "'SF Mono',Menlo,Consolas,'Courier New',monospace";
const INK = '#0B0F19';

/** Postal address for the footer of commercial email. Set MERIT_POSTAL_ADDRESS once there is one to print. */
const POSTAL = (process.env.MERIT_POSTAL_ADDRESS || '').trim();

export const SITE = (process.env.NEXT_PUBLIC_SITE_URL || 'https://meritsciences.com').replace(/\/$/, '');

export function esc(s: string): string {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Make a site-relative path absolute so it loads in an inbox. */
export function abs(src: string): string {
  return src.startsWith('http') ? src : `${SITE}${src.startsWith('/') ? '' : '/'}${src}`;
}

export function money(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export type Theme = {
  /** Page behind the sheet. */
  field: string;
  sheet: string;
  /** Headline-weight text. */
  strong: string;
  text: string;
  soft: string;
  line: string;
  /** Quiet panel color for stats and product tiles. */
  tile: string;
  accent: string;
  /** Text set on the accent color. */
  onAccent: string;
  /** Wordmark dot and small highlights. */
  dot: string;
  /** The opening panel: its ground, its headline color, the second headline tone, and its button. */
  hero: { bg: string; ink: string; tone: string; sub: string; btn: string; btnInk: string };
};

const LIGHT = { field: '#ECECE6', sheet: '#FFFFFF', strong: INK, text: '#262B36', soft: '#6A7080', line: '#E6E6E1' };

export const THEMES = {
  signup: {
    ...LIGHT, tile: '#EEF1FF', accent: '#2443D6', onAccent: '#FFFFFF', dot: '#7C93FF',
    hero: { bg: '#2443D6', ink: '#FFFFFF', tone: '#B9C6FF', sub: '#DCE3FF', btn: '#FFFFFF', btnInk: '#1B34B4' },
  },
  cart: {
    ...LIGHT, tile: '#FFF1E6', accent: '#E8590C', onAccent: '#FFFFFF', dot: '#FF9A52',
    hero: { bg: '#E8590C', ink: '#0B0F19', tone: '#FFFFFF', sub: '#FFE9DA', btn: '#0B0F19', btnInk: '#FFFFFF' },
  },
  // Orange too (Parker, 2026-11-29): same heat as the cart emails, with the button in ink.
  order: {
    ...LIGHT, tile: '#FFF1E6', accent: '#E8590C', onAccent: '#FFFFFF', dot: '#FF9A52',
    hero: { bg: '#E8590C', ink: '#0B0F19', tone: '#FFFFFF', sub: '#FFE9DA', btn: '#0B0F19', btnInk: '#FFFFFF' },
  },
  promo: {
    field: '#000000', sheet: '#07080C', strong: '#FFFFFF', text: '#D5D9E4', soft: '#8E94A6', line: '#22252E',
    tile: '#12141B', accent: '#4D6BFF', onAccent: '#FFFFFF', dot: '#5A78FF',
    hero: { bg: '#000000', ink: '#FFFFFF', tone: '#5A78FF', sub: '#C9D1E6', btn: '#4D6BFF', btnInk: '#FFFFFF' },
  },
} satisfies Record<string, Theme>;

export type LifecycleShell = {
  theme: Theme;
  subject: string;
  /** Inbox preview line shown after the subject. */
  preheader: string;
  /** The opening panel. Account notices leave it out and get a plain wordmark bar instead. */
  hero?: {
    /** First line of the headline. */
    title: string;
    /** Second line, in the theme's second tone. */
    tone?: string;
    sub?: string;
    /** The main button, repeated at the end of the body by the template. */
    cta?: { label: string; href: string };
    /** The wide picture under the panel. */
    img?: { src: string; alt: string };
    href: string;
  };
  /** Sections built with kit(theme). */
  body: string;
  unsubscribeUrl?: string;
  /** Why the reader is getting this. */
  reason: string;
};

export function wrapLifecycleEmail(s: LifecycleShell): string {
  const t = s.theme;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><title>${esc(s.subject)}</title>
<style>
  @import url('https://fonts.googleapis.com/css2?family=Inter+Tight:wght@800&display=swap');
  @media (max-width:520px){
    .h1{font-size:40px!important;line-height:41px!important}
    .spot{font-size:21px!important;line-height:25px!important}
    .px{padding-left:24px!important;padding-right:24px!important}
    .lede{font-size:22px!important;line-height:30px!important}
    .big{font-size:28px!important;line-height:31px!important}
    .code{font-size:21px!important;line-height:26px!important;letter-spacing:0.03em!important}
    .pct{font-size:40px!important;line-height:44px!important}
    .cpl{padding-left:18px!important}
    .cpr{padding-left:6px!important;padding-right:6px!important}
    .statc{padding-right:8px!important}
  }
  /* The narrowest phones (320 to 360 wide). */
  @media (max-width:360px){
    .h1{font-size:34px!important;line-height:36px!important}
    .px{padding-left:18px!important;padding-right:18px!important}
    .lede{font-size:20px!important;line-height:27px!important}
    .big{font-size:22px!important;line-height:26px!important}
    .code{font-size:17px!important;line-height:22px!important;letter-spacing:0.01em!important}
    .pct{font-size:32px!important;line-height:36px!important}
    .cpl{padding-left:14px!important}
    .thumb{width:54px!important;height:54px!important}
    .thumbc{width:54px!important}
    .price{font-size:14px!important}
  }
</style></head>
<body style="margin:0;padding:0;background:${t.field};font-family:${SANS};color:${t.text};-webkit-font-smoothing:antialiased;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:${t.field};">${esc(s.preheader)}</div>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${t.field}" style="background:${t.field};">
    <tr><td align="center" style="padding:24px 10px 36px;">
      <table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0" bgcolor="${t.sheet}" style="width:100%;max-width:600px;background:${t.sheet};border-radius:14px;overflow:hidden;">
        ${
          s.hero
            ? `<tr><td class="px" bgcolor="${t.hero.bg}" style="background:${t.hero.bg};padding:26px 40px 36px;">
          <p style="margin:0 0 30px;font-family:${DISPLAY};font-size:22px;line-height:24px;font-weight:800;letter-spacing:-0.03em;"><a href="${SITE}" style="color:${t.hero.ink};text-decoration:none;">Merit<span style="color:${t.hero.tone};">.</span></a></p>
          <h1 class="h1" style="margin:0;font-family:${DISPLAY};font-size:54px;line-height:54px;font-weight:800;letter-spacing:-0.035em;color:${t.hero.ink};">${s.hero.title}${
            s.hero.tone ? `<br><span style="color:${t.hero.tone};">${s.hero.tone}</span>` : ''
          }</h1>
          ${s.hero.sub ? `<p style="margin:16px 0 0;font-size:18px;line-height:26px;font-weight:500;color:${t.hero.sub};">${s.hero.sub}</p>` : ''}
          ${
            s.hero.cta
              ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:26px 0 0;"><tr><td bgcolor="${t.hero.btn}" style="background:${t.hero.btn};border-radius:10px;">
            <a href="${esc(s.hero.cta.href)}" style="display:inline-block;padding:16px 26px;font-family:${SANS};font-size:17px;line-height:22px;font-weight:700;letter-spacing:-0.01em;color:${t.hero.btnInk};text-decoration:none;border-radius:10px;">${s.hero.cta.label} &rarr;</a>
          </td></tr></table>`
              : ''
          }
        </td></tr>${
          s.hero.img
            ? `<tr><td bgcolor="${t.hero.bg}" style="background:${t.hero.bg};font-size:0;line-height:0;">
          <a href="${esc(s.hero.href)}"><img src="${abs(s.hero.img.src)}" alt="${esc(s.hero.img.alt)}" width="600" style="display:block;width:100%;max-width:600px;height:auto;border:0;" /></a>
        </td></tr>`
            : ''
        }`
            : `<tr><td class="px" bgcolor="${INK}" style="background:${INK};padding:22px 40px;font-family:${SANS};font-size:24px;line-height:26px;font-weight:700;letter-spacing:-0.03em;"><a href="${SITE}" style="color:#ffffff;text-decoration:none;">Merit<span style="color:${t.dot};">.</span></a></td></tr>`
        }
        ${s.body}
        <tr><td class="px" bgcolor="${INK}" style="background:${INK};padding:30px 40px 32px;">
          <p style="margin:0 0 14px;font-family:${SANS};font-size:24px;line-height:26px;font-weight:700;letter-spacing:-0.03em;"><a href="${SITE}" style="color:#ffffff;text-decoration:none;">Merit<span style="color:${t.dot};">.</span></a></p>
          <p style="margin:0 0 4px;font-size:13px;line-height:20px;color:#B4BACB;">Merit Sciences${POSTAL ? ` &middot; ${esc(POSTAL)}` : ''}</p>
          <p style="margin:0;font-size:13px;line-height:20px;color:#8E94A6;">Reply to this email and a person will answer.${
            s.unsubscribeUrl ? ` <a href="${esc(s.unsubscribeUrl)}" style="color:#8E94A6;text-decoration:underline;">Unsubscribe</a>` : ''
          }</p>
          <p style="margin:12px 0 0;font-size:11px;line-height:17px;color:#6E7486;">For research use only. Not for human or veterinary use.</p>
        </td></tr>
      </table>
      <p style="max-width:600px;margin:14px auto 0;font-family:${SANS};font-size:11px;line-height:17px;color:#8A8F9C;text-align:center;">${esc(s.reason)}</p>
    </td></tr>
  </table>
</body></html>`;
}

export type ItemRow = { title: string; meta?: string; price?: string; imageUrl?: string | null; href?: string };
const wrapLink = (href: string | undefined, html: string) => (href ? `<a href="${esc(href)}" style="text-decoration:none;color:inherit;">${html}</a>` : html);
export type Card = { title: string; price: string; was?: string; imageUrl?: string | null; href: string; note?: string };
/** One product's current lab result, for the proof rows. */
export type LabRow = { title: string; imageUrl?: string | null; purity?: string | null; batchLabel?: string | null; href: string };

/** The parts of an email body, colored for one theme. */
export function kit(t: Theme) {
  /** A padded band of the sheet. Everything in a body sits inside one. */
  const sec = (html: string, bg: string = t.sheet, pad = '42px 40px 40px') =>
    `<tr><td class="px" bgcolor="${bg}" style="background:${bg};padding:${pad};">${html}</td></tr>`;

  /** The opening sentence, set large. */
  const lede = (html: string) =>
    `<p class="lede" style="margin:0 0 20px;font-family:${SANS};font-size:26px;line-height:35px;font-weight:700;letter-spacing:-0.012em;color:${t.strong};">${html}</p>`;

  const p = (html: string) => `<p style="margin:0 0 20px;font-size:16px;line-height:27px;color:${t.text};">${html}</p>`;

  const small = (html: string) => `<p style="margin:20px 0 0;font-size:13px;line-height:21px;color:${t.soft};">${html}</p>`;

  const link = (label: string, href: string) =>
    `<a href="${esc(href)}" style="color:${t.accent === INK ? '#2443D6' : t.accent};font-weight:600;text-decoration:underline;">${label}</a>`;

  /** Full-width button in the theme's color. */
  const button = (label: string, href: string) =>
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:28px 0 2px;"><tr><td align="center" bgcolor="${t.accent}" style="background:${t.accent};border-radius:10px;">
      <a href="${esc(href)}" style="display:block;padding:18px 24px;font-family:${SANS};font-size:17px;line-height:22px;font-weight:700;letter-spacing:-0.01em;color:${t.onAccent};text-decoration:none;border-radius:10px;">${label} &rarr;</a>
    </td></tr></table>`;

  /** The discount code as a coupon: code on the left, the number on the right. */
  const coupon = (code: string, pct: number, caption: string) =>
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${t.accent}" style="margin:8px 0 6px;background:${t.accent};border-radius:12px;"><tr>
      <td class="cpl" style="padding:26px 0 26px 28px;">
        <div style="font-size:11px;line-height:16px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:${t.onAccent};opacity:0.75;">Your code</div>
        <div class="code" style="margin-top:6px;font-family:${MONO};font-size:30px;line-height:34px;font-weight:700;letter-spacing:0.06em;color:${t.onAccent};">${esc(code)}</div>
        <div style="margin-top:10px;font-size:14px;line-height:21px;color:${t.onAccent};opacity:0.85;">${caption}</div>
      </td>
      <td width="1" style="border-left:2px dashed ${t.onAccent};opacity:0.4;font-size:0;">&nbsp;</td>
      <td class="cpr" align="center" width="32%" style="padding:26px 12px;">
        <div class="pct" style="font-family:${SANS};font-size:54px;line-height:58px;font-weight:800;letter-spacing:-0.03em;color:${t.onAccent};">${pct}%</div>
        <div style="font-size:12px;line-height:16px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:${t.onAccent};opacity:0.75;">off</div>
      </td>
    </tr></table>`;

  /** Up to three big figures side by side, each with a line under it. */
  const stats = (list: [string, string][]) => {
    const w = Math.floor(100 / list.length);
    const cells = list
      .map(
        ([n, label], i) => `<td class="statc" valign="top" width="${w}%" style="padding:0 ${i === list.length - 1 ? 0 : 12}px 0 0;">
        <div class="big" style="font-family:${SANS};font-size:34px;line-height:40px;font-weight:800;letter-spacing:-0.025em;color:${t.strong};">${n}</div>
        <div style="margin-top:8px;font-size:14px;line-height:21px;color:${t.soft};">${label}</div>
      </td>`,
      )
      .join('');
    return sec(`<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr>${cells}</tr></table>`, t.tile, '30px 40px 30px');
  };

  /** Numbered steps, for things that really happen in order. */
  const steps = (list: [string, string][]) =>
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:10px 0 0;">${list
      .map(
        ([head, body], i) => `<tr>
      <td valign="top" width="58" style="padding:20px 0;border-top:1px solid ${t.line};font-family:${SANS};font-size:34px;line-height:38px;font-weight:800;letter-spacing:-0.03em;color:${t.accent === INK ? '#2443D6' : t.accent};">${i + 1}</td>
      <td valign="top" style="padding:20px 0;border-top:1px solid ${t.line};">
        <div style="font-size:18px;line-height:24px;font-weight:700;letter-spacing:-0.01em;color:${t.strong};">${head}</div>
        <div style="margin-top:6px;font-size:15px;line-height:24px;color:${t.text};">${body}</div>
      </td></tr>`,
      )
      .join('')}</table>`;

  /** Question on top in bold, answer under it. */
  const qa = (list: [string, string][]) =>
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:6px 0 0;">${list
      .map(
        ([q, a]) => `<tr><td style="padding:20px 0;border-top:1px solid ${t.line};">
        <div style="font-size:18px;line-height:24px;font-weight:700;letter-spacing:-0.01em;color:${t.strong};">${q}</div>
        <div style="margin-top:6px;font-size:15px;line-height:24px;color:${t.text};">${a}</div>
      </td></tr>`,
      )
      .join('')}</table>`;

  /** Line items: thumbnail, title, a quiet second line, price on the right. */
  const items = (list: ItemRow[], total?: { label: string; value: string }) => {
    const body = list
      .map((i) => {
        const img = i.imageUrl
          ? `<img class="thumb" src="${abs(i.imageUrl)}" alt="" width="72" height="72" style="display:block;width:72px;height:72px;border:0;border-radius:10px;background:${t.tile};" />`
          : `<div class="thumb" style="width:72px;height:72px;border-radius:10px;background:${t.tile};"></div>`;
        return `<tr>
        <td class="thumbc" width="72" valign="top" style="padding:12px 0;border-top:1px solid ${t.line};">${wrapLink(i.href, img)}</td>
        <td valign="middle" style="padding:12px 16px;border-top:1px solid ${t.line};">
          <div style="font-size:17px;line-height:22px;font-weight:700;letter-spacing:-0.01em;color:${t.strong};">${esc(i.title)}</div>
          ${i.meta ? `<div style="margin-top:2px;font-size:13px;line-height:19px;color:${t.soft};">${esc(i.meta)}</div>` : ''}
        </td>
        <td class="price" valign="middle" align="right" style="padding:12px 0;border-top:1px solid ${t.line};font-size:16px;line-height:21px;font-weight:600;color:${t.strong};white-space:nowrap;">${i.price ? esc(i.price) : ''}</td>
      </tr>`;
      })
      .join('');
    const foot = total
      ? `<tr>
        <td colspan="2" style="padding:16px 0 0;border-top:2px solid ${t.strong};font-size:13px;line-height:21px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${t.soft};">${esc(total.label)}</td>
        <td align="right" style="padding:16px 0 0;border-top:2px solid ${t.strong};font-family:${SANS};font-size:24px;line-height:26px;font-weight:800;letter-spacing:-0.03em;color:${t.strong};white-space:nowrap;">${esc(total.value)}</td>
      </tr>`
      : '';
    return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:14px 0 4px;">${body}${foot}</table>`;
  };

  /** Product cards, two to a row. `was` strikes the old price beside the new one. */
  const cards = (list: Card[]) => {
    const cell = (c: Card | undefined, left: boolean) =>
      c
        ? `<td valign="top" width="50%" style="padding:0 ${left ? 8 : 0}px 16px ${left ? 0 : 8}px;">
        <a href="${esc(c.href)}" style="text-decoration:none;">
          ${
            c.imageUrl
              ? `<img src="${abs(c.imageUrl)}" alt="${esc(c.title)}" width="252" style="display:block;width:100%;height:auto;border:0;border-radius:12px;background:${t.tile};" />`
              : `<div style="height:200px;border-radius:12px;background:${t.tile};"></div>`
          }
          <div style="margin-top:10px;font-size:17px;line-height:22px;font-weight:700;letter-spacing:-0.01em;color:${t.strong};">${esc(c.title)}</div>
          ${c.note ? `<div style="margin-top:2px;font-size:13px;line-height:19px;color:${t.soft};">${esc(c.note)}</div>` : ''}
          <div style="margin-top:2px;font-size:15px;line-height:21px;color:${t.text};">${
            c.was ? `<span style="color:${t.soft};text-decoration:line-through;">${esc(c.was)}</span>&nbsp; <span style="font-weight:700;color:${t.accent};">${esc(c.price)}</span>` : esc(c.price)
          }</div>
        </a>
      </td>`
        : `<td width="50%"></td>`;
    const out: string[] = [];
    for (let i = 0; i < list.length; i += 2) out.push(`<tr>${cell(list[i], true)}${cell(list[i + 1], false)}</tr>`);
    return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:18px 0 0;">${out.join('')}</table>`;
  };

  /** A slim dark band across the sheet that names a live offer. */
  const banner = (html: string) =>
    `<tr><td class="px" bgcolor="${INK}" style="background:${INK};padding:14px 40px;font-size:14px;line-height:21px;font-weight:600;color:#ffffff;">${html}</td></tr>`;

  /** The lead item, shown large: picture on a tinted tile, the facts beside it. */
  const spotlight = (i: ItemRow) =>
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${t.tile}" style="margin:6px 0 0;background:${t.tile};border-radius:14px;"><tr>
      <td width="42%" valign="middle" style="padding:14px 0 14px 14px;">${
        i.imageUrl
          ? wrapLink(i.href, `<img src="${abs(i.imageUrl)}" alt="${esc(i.title)}" width="230" style="display:block;width:100%;max-width:230px;height:auto;border:0;border-radius:10px;" />`)
          : ''
      }</td>
      <td valign="middle" style="padding:18px 16px 18px 18px;">
        <div style="font-size:11px;line-height:16px;font-weight:700;letter-spacing:0.16em;text-transform:uppercase;color:${t.accent === INK ? '#2443D6' : t.accent};">In your cart</div>
        <div class="spot" style="margin-top:8px;font-family:${SANS};font-size:26px;line-height:30px;font-weight:800;letter-spacing:-0.02em;color:${t.strong};">${wrapLink(i.href, esc(i.title))}</div>
        ${i.meta ? `<div style="margin-top:6px;font-size:14px;line-height:20px;color:${t.soft};">${esc(i.meta)}</div>` : ''}
        ${i.price ? `<div style="margin-top:12px;font-size:20px;line-height:24px;font-weight:700;color:${t.strong};">${esc(i.price)}</div>` : ''}
      </td>
    </tr></table>`;

  /** Free shipping, said the way that fits this cart: a bar when the line is in reach, the plain cost when it is not. */
  const meter = (haveCents: number, goalCents: number, flatCents: number) => {
    const line = (html: string) => `<p style="margin:22px 0 0;font-size:14px;line-height:21px;color:${t.text};">${html}</p>`;
    if (haveCents >= goalCents) return line(`<strong style="color:${t.strong};">This order ships free.</strong>`);
    const goal = money(goalCents).replace('.00', '');
    if (goalCents - haveCents > 10_000) return line(`Standard shipping is ${money(flatCents)}, and free at ${goal}.`);
    const pct = Math.max(6, Math.round((haveCents / goalCents) * 100));
    return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:22px 0 0;"><tr><td style="font-size:14px;line-height:21px;color:${t.text};padding:0 0 9px;"><strong style="color:${t.strong};">${money(goalCents - haveCents)} from free shipping.</strong> Standard shipping is free at ${goal}.</td></tr>
      <tr><td bgcolor="${t.line}" style="background:${t.line};border-radius:6px;font-size:0;line-height:0;">
        <table role="presentation" width="${pct}%" cellspacing="0" cellpadding="0" border="0"><tr><td height="8" bgcolor="${t.accent}" style="height:8px;background:${t.accent};border-radius:6px;font-size:0;line-height:0;">&nbsp;</td></tr></table>
      </td></tr></table>`;
  };

  /** The sums: quiet rows, then the number that matters. */
  const sums = (rows: [string, string][], total: [string, string]) =>
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:18px 0 0;">${rows
      .map(
        ([l, v]) => `<tr><td style="padding:5px 0;font-size:15px;line-height:22px;color:${t.text};">${l}</td><td align="right" style="padding:5px 0;font-size:15px;line-height:22px;font-weight:600;color:${t.strong};white-space:nowrap;">${v}</td></tr>`,
      )
      .join('')}
      <tr><td style="padding:14px 0 0;border-top:2px solid ${t.strong};font-size:13px;line-height:21px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${t.soft};">${total[0]}</td>
      <td align="right" style="padding:14px 0 0;border-top:2px solid ${t.strong};font-family:${SANS};font-size:28px;line-height:30px;font-weight:800;letter-spacing:-0.03em;color:${t.accent === INK ? t.strong : t.accent};white-space:nowrap;">${total[1]}</td></tr></table>`;

  /** One row per product: the picture, the batch, and the purity figure set large. */
  const lab = (list: LabRow[]) =>
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:10px 0 0;">${list
      .map(
        (r) => `<tr>
        <td width="64" valign="middle" style="padding:16px 0;border-top:1px solid ${t.line};">${
          r.imageUrl
            ? `<img src="${abs(r.imageUrl)}" alt="" width="64" height="64" style="display:block;width:64px;height:64px;border:0;border-radius:10px;background:${t.tile};" />`
            : `<div style="width:64px;height:64px;border-radius:10px;background:${t.tile};"></div>`
        }</td>
        <td valign="middle" style="padding:16px 14px;border-top:1px solid ${t.line};">
          <div style="font-size:17px;line-height:22px;font-weight:700;letter-spacing:-0.01em;color:${t.strong};">${esc(r.title)}</div>
          <div style="margin-top:3px;font-size:13px;line-height:19px;color:${t.soft};">${r.batchLabel ? `${esc(r.batchLabel)} · ` : ''}<a href="${esc(r.href)}" style="color:${t.accent === INK ? '#2443D6' : t.accent};font-weight:600;text-decoration:underline;">Read the report</a></div>
        </td>
        <td valign="middle" align="right" style="padding:16px 0;border-top:1px solid ${t.line};white-space:nowrap;">${
          r.purity
            ? `<div style="font-family:${SANS};font-size:26px;line-height:28px;font-weight:800;letter-spacing:-0.03em;color:${t.strong};">${esc(r.purity)}</div><div style="font-size:11px;line-height:16px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:${t.soft};">purity</div>`
            : `<div style="font-size:12px;line-height:17px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:${t.soft};">Tested</div>`
        }</td>
      </tr>`,
      )
      .join('')}</table>`;

  /** A price ladder: one row per way to buy, the best one filled in. */
  const ladder = (rows: { label: string; each: string; note: string; best?: boolean }[]) =>
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:12px 0 0;">${rows
      .map((r) => {
        const bg = r.best ? t.accent : t.tile;
        const fg = r.best ? t.onAccent : t.strong;
        const sub = r.best ? t.onAccent : t.soft;
        return `<tr><td style="padding:0 0 8px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${bg}" style="background:${bg};border-radius:12px;"><tr>
          <td style="padding:18px 20px;">
            <div style="font-size:18px;line-height:23px;font-weight:700;letter-spacing:-0.01em;color:${fg};">${r.label}</div>
            <div style="margin-top:2px;font-size:14px;line-height:20px;color:${sub};${r.best ? 'opacity:0.85;' : ''}">${r.note}</div>
          </td>
          <td align="right" style="padding:18px 20px;white-space:nowrap;">
            <div style="font-family:${SANS};font-size:26px;line-height:28px;font-weight:800;letter-spacing:-0.03em;color:${fg};">${r.each}</div>
            <div style="font-size:11px;line-height:16px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:${sub};${r.best ? 'opacity:0.8;' : ''}">per vial</div>
          </td></tr></table></td></tr>`;
      })
      .join('')}</table>`;

  /** A labeled figure with a plain-words reading of it, for explaining a lab report. */
  const readout = (rows: { figure: string; label: string; body: string }[]) =>
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:12px 0 0;">${rows
      .map(
        (r) => `<tr><td style="padding:0 0 8px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${t.tile}" style="background:${t.tile};border-radius:12px;"><tr>
          <td width="38%" valign="middle" style="padding:20px 0 20px 20px;">
            <div class="big" style="font-family:${SANS};font-size:30px;line-height:32px;font-weight:800;letter-spacing:-0.03em;color:${t.accent === INK ? '#2443D6' : t.accent};">${r.figure}</div>
            <div style="margin-top:4px;font-size:11px;line-height:16px;font-weight:700;letter-spacing:0.14em;text-transform:uppercase;color:${t.soft};">${r.label}</div>
          </td>
          <td valign="middle" style="padding:20px 20px 20px 14px;font-size:15px;line-height:23px;color:${t.text};">${r.body}</td>
        </tr></table></td></tr>`,
      )
      .join('')}</table>`;

  /** Big tappable choices, one per row. */
  const choices = (list: { label: string; sub: string; href: string }[]) =>
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin:12px 0 0;">${list
      .map(
        (c) => `<tr><td style="padding:0 0 8px;"><a href="${esc(c.href)}" style="text-decoration:none;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="${t.tile}" style="background:${t.tile};border-radius:12px;"><tr>
          <td style="padding:17px 20px;">
            <div style="font-size:18px;line-height:23px;font-weight:700;letter-spacing:-0.01em;color:${t.strong};">${esc(c.label)}</div>
            <div style="margin-top:2px;font-size:14px;line-height:20px;color:${t.soft};">${esc(c.sub)}</div>
          </td>
          <td align="right" width="48" style="padding:17px 20px;font-size:22px;line-height:24px;font-weight:700;color:${t.accent === INK ? '#2443D6' : t.accent};">&rarr;</td>
        </tr></table></a></td></tr>`,
      )
      .join('')}</table>`;

  return { sec, lede, p, small, link, button, coupon, stats, steps, qa, items, cards, banner, spotlight, meter, sums, lab, ladder, readout, choices };
}
