import { PROPERTY_TYPES, RENTAL_PERIODS } from '@realtor/domain';
import type { MobilePublicCatalogueConfig } from './pilot-catalogue.ts';
import {
  createMobileReferenceSearchStore,
  emptyMobileReferenceFilters,
  prepareMobileReferenceSearch,
  type MobileSearchStorage,
  type MobileReferenceFilters,
} from './reference-search.ts';

export type MobilePilotFilters = MobileReferenceFilters;
export const defaultMobilePilotFilters: Readonly<MobilePilotFilters> = Object.freeze({
  ...emptyMobileReferenceFilters,
  purpose: 'rent',
  period: 'month',
});
const keys = Object.keys(defaultMobilePilotFilters);
function capture(input: unknown): MobilePilotFilters | null {
  if (
    !input ||
    Object.getPrototypeOf(input) !== Object.prototype ||
    Reflect.ownKeys(input).length !== keys.length
  )
    return null;
  const result: Record<string, string> = {};
  for (const key of keys) {
    const d = Object.getOwnPropertyDescriptor(input, key);
    if (!d?.enumerable || !Object.hasOwn(d, 'value') || typeof d.value !== 'string') return null;
    result[key] = d.value;
  }
  if (
    !['', 'rent', 'sale'].includes(result.purpose!) ||
    !['', ...RENTAL_PERIODS].includes(result.period!) ||
    !['', ...PROPERTY_TYPES].includes(result.type!) ||
    !['', 'over'].includes(result.minMode!) ||
    !['', 'at_least'].includes(result.bedsMode!) ||
    !['catalogue', 'title', 'price_low', 'price_high'].includes(result.sort!)
  )
    return null;
  return result as unknown as MobilePilotFilters;
}
function full(filters: MobilePilotFilters) {
  return {
    ...emptyMobileReferenceFilters,
    ...filters,
    period: filters.purpose === 'rent' ? filters.period : ('' as const),
  };
}
export function prepareMobilePilotSearch(input: unknown) {
  const filters = capture(input);
  return filters
    ? prepareMobileReferenceSearch(full(filters))
    : { status: 'invalid' as const, message: 'Check the search filters and try again.' };
}
/** Shared visible public criteria only; no accounts, original writes or cached stock. */
export function createMobilePilotSearchStore(
  storage: MobileSearchStorage,
  config: MobilePublicCatalogueConfig,
  waitMs = 3000,
) {
  const store = createMobileReferenceSearchStore(storage, config, waitMs);
  return Object.freeze({
    async load() {
      const saved = await store.load();
      if (saved.status !== 'ready') return saved;
      // The current screen now renders the same complete public form as the
      // reference catalogue. Existing v1 records already store these fields.
      const filters = capture(saved.filters);
      if (!filters)
        return {
          status: (await store.clear()) ? ('discarded' as const) : ('unavailable' as const),
        };
      return { status: 'ready' as const, filters };
    },
    save(input: unknown) {
      const filters = capture(input);
      if (!filters) return Promise.resolve(false);
      return store.save(full(filters));
    },
    clear: store.clear,
  });
}
