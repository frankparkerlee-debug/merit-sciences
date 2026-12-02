'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { isReferredVisitor } from '@/lib/welcome-offer';

/**
 * Renders its children for everyone except a visitor who arrived through an
 * affiliate link. They get the affiliate's offer, never Merit's, so any copy
 * promising the welcome discount is hidden for them (or replaced by
 * `fallback`). Decided on the client from the readable `merit_referred`
 * cookie, so server pages stay static.
 */
export function HideIfReferred({ children, fallback = null }: { children: ReactNode; fallback?: ReactNode }) {
  const [referred, setReferred] = useState(false);
  useEffect(() => { setReferred(isReferredVisitor()); }, []);
  return <>{referred ? fallback : children}</>;
}
