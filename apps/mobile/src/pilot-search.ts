import { RENTAL_PERIODS } from '@realtor/domain';
import type { MobilePilotConfig } from './pilot-catalogue.ts';
import {
  createMobileReferenceSearchStore,
  emptyMobileReferenceFilters,
  prepareMobileReferenceSearch,
  type MobileSearchStorage,
} from './reference-search.ts';

export interface MobilePilotFilters {
  location: string;
  min: string;
  max: string;
  beds: string;
  purpose: 'rent' | 'sale';
  period: 'day' | 'week' | 'month' | 'year';
}
export const defaultMobilePilotFilters: Readonly<MobilePilotFilters> = Object.freeze({
  location: '',
  min: '',
  max: '',
  beds: '',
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
    !['rent', 'sale'].includes(result.purpose!) ||
    !RENTAL_PERIODS.includes(result.period as MobilePilotFilters['period'])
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
/** Six visible public criteria only; no accounts, original writes or cached stock. */
export function createMobilePilotSearchStore(
  storage: MobileSearchStorage,
  config: MobilePilotConfig,
  waitMs = 3000,
) {
  const store = createMobileReferenceSearchStore(storage, config, waitMs);
  return Object.freeze({
    async load() {
      const saved = await store.load();
      if (saved.status !== 'ready') return saved;
      const f = saved.filters;
      // Never silently restore active criteria absent from this screen.
      if (
        f.type ||
        f.minMode ||
        f.bedsMode ||
        f.privateBaths ||
        f.sharedBaths ||
        f.sort !== 'catalogue' ||
        !f.purpose
      )
        return {
          status: (await store.clear()) ? ('discarded' as const) : ('unavailable' as const),
        };
      const filters = capture({
        location: f.location,
        min: f.min,
        max: f.max,
        beds: f.beds,
        purpose: f.purpose,
        period: f.period || 'month',
      });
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
