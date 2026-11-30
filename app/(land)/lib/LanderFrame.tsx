import Link from 'next/link';

/**
 * Header and footer shared by the paid-search landers. The (land) root has
 * no site chrome on purpose, so each lander carries its own business
 * identity: who is selling, where from, how to reach them, and the policies.
 * Nothing here links into the catalog; the only forward path is the buy
 * button on the page itself.
 */
export const STORE = 'https://meritsciences.com';

const POLICIES: Array<[string, string]> = [
  ['Shipping and returns', '/shipping'],
  ['Terms', '/terms'],
  ['Privacy', '/privacy'],
  ['Research disclosure', '/research-disclosure'],
];

export function LanderHeader() {
  return (
    <header className="max-w-[1040px] mx-auto px-5 lg:px-10 pt-5 pb-2 flex items-center justify-between">
      <span className="font-display font-extrabold tracking-[-0.03em] text-[21px] text-ink">
        Merit<span className="text-cobalt">.</span>
      </span>
      <span className="font-mono text-[11px] tracking-[0.16em] uppercase text-ink-muted">Ships from Texas</span>
    </header>
  );
}

export function LanderFooter() {
  return (
    <footer className="bg-paper border-t border-ink/8 text-ink-soft pb-28 lg:pb-0">
      <div className="max-w-[1040px] mx-auto px-5 lg:px-10 py-12 grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_auto] gap-8">
        <div className="text-[13.5px] leading-[1.75]">
          <p className="font-display font-bold text-ink text-[16px]">Merit Sciences LLC</p>
          <p>Texas, United States</p>
          <p>
            <a href="mailto:support@meritsciences.com" className="underline-offset-4 hover:underline hover:text-ink">
              support@meritsciences.com
            </a>
          </p>
        </div>
        <nav aria-label="Policies" className="flex flex-wrap gap-x-6 gap-y-2 text-[13.5px] lg:justify-end">
          {POLICIES.map(([label, path]) => (
            <Link key={path} href={`${STORE}${path}`} className="underline-offset-4 hover:underline hover:text-ink">
              {label}
            </Link>
          ))}
        </nav>
      </div>
      <p className="max-w-[1040px] mx-auto px-5 lg:px-10 pb-12 font-mono text-[11px] leading-[1.7] text-ink-muted">
        For research use only. Not for human or veterinary use. Not evaluated or approved by the FDA. Merit makes no
        claim about what any compound does.
      </p>
    </footer>
  );
}

export function Kicker({ children }: { children: React.ReactNode }) {
  return <p className="font-mono text-[11px] tracking-[0.18em] uppercase text-ink-muted">{children}</p>;
}
