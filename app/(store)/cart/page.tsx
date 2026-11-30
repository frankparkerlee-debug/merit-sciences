import { getStoreSettings } from '@/lib/store-settings';
import { CartView } from './CartView';

export const dynamic = 'force-dynamic';

export default async function CartPage() {
  const settings = await getStoreSettings();
  return <CartView freeShippingThresholdCents={settings.freeShippingThreshold} />;
}
