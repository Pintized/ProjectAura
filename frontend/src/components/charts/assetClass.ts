import type { AssetClass } from '@/api/schemas'

/** Display labels for asset classes, shared by the allocation legend and holdings tables. */
export const ASSET_CLASS_LABEL: Record<AssetClass, string> = { stocks: 'Stocks', bonds: 'Bonds', cash: 'Cash', other: 'Other' }
