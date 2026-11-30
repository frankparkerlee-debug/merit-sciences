// The six paid-search landing pages. The slug is what the ad's final URL
// carries; the handle is the product record it sells. Headlines name the
// compound and strength exactly as a buyer searches for it, which is what
// Google's ad relevance and landing page experience are scored on. Nothing
// here says what a compound does.
export type Lander = {
  slug: string;
  handle: string;
  h1: string;
  /** Short line under the H1: what is in the vial, nothing more. */
  contents: string;
  /** One related product, the next step up in the same family, or none. */
  related?: { slug: string; label: string };
};

export const LANDERS: Lander[] = [
  {
    slug: 'wolverine',
    handle: 'bpc-10mg-tb-10mg-wolverine-20mg',
    h1: 'Wolverine Blend: BPC-157 10 mg + TB-500 10 mg',
    contents: 'Two peptides in one 20 mg vial, lyophilized.',
  },
  {
    slug: 'klow',
    handle: 'bpc157-ghk-cu-50-tb500-kpv-klow-80mg',
    h1: 'Klow Blend: BPC-157 + GHK-Cu 50 mg + TB-500 + KPV',
    contents: 'Four peptides in one 80 mg vial, lyophilized.',
  },
  {
    slug: 'bpc-157',
    handle: 'bpc-157-10mg',
    h1: 'BPC-157 10 mg',
    contents: 'Single peptide, 10 mg vial, lyophilized.',
    related: { slug: 'wolverine', label: 'Wolverine Blend: BPC-157 10 mg + TB-500 10 mg' },
  },
  {
    slug: 'ghk-cu',
    handle: 'ghk-cu',
    h1: 'GHK-Cu 100 mg',
    contents: 'Copper peptide, 100 mg vial, lyophilized.',
    related: { slug: 'klow', label: 'Klow Blend: BPC-157 + GHK-Cu 50 mg + TB-500 + KPV' },
  },
  {
    slug: 'mots-c',
    handle: 'mots-c',
    h1: 'MOTS-c 40 mg',
    contents: 'Single peptide, 40 mg vial, lyophilized.',
  },
  {
    slug: 'cjc-1295-ipamorelin',
    handle: 'cjc-1295-w-o-dac-10-ipa-10-20mg',
    h1: 'CJC-1295 (no DAC) 10 mg + Ipamorelin 10 mg',
    contents: 'Two peptides in one 20 mg vial, lyophilized.',
  },
];

export function landerBySlug(slug: string): Lander | undefined {
  return LANDERS.find((l) => l.slug === slug);
}
