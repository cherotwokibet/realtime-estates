import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { fetch as expoFetch } from 'expo/fetch';
import { type PublicPropertyV2, type PublicSearchInput } from '@realtor/api-client';
import { formatKes, kesFromMinor } from '@realtor/domain';
import { getDemoTheme } from '@realtor/demo';
import { KeyboardForm } from './KeyboardForm';
import { CatalogueButton } from './ReferenceCatalogueButton';
import { createReferenceCatalogueStyles } from './reference-theme';
import { SyntheticPropertyEnquiry } from './SyntheticPropertyEnquiry';
import PublishedPhotoGallery from './PublishedPhotoGallery';
import {
  loadMobilePilotCatalogue,
  readMobilePilotProperty,
  type MobilePilotConfig,
} from './pilot-catalogue';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { MobileCustomerSession } from './customer-session';
import { PilotCustomerAccount, type PilotAccountControls } from './PilotCustomerAccount';
import { FavouriteDetail } from './ReferenceFavourites';
import {
  createMobilePilotSearchStore,
  defaultMobilePilotFilters,
  prepareMobilePilotSearch,
  type MobilePilotFilters,
} from './pilot-search';

export function MobilePilotCatalogue({ config }: { config: MobilePilotConfig }) {
  const scope = `${config.tenantSlug}:${config.apiOrigin}:${config.customerMode ?? 'guest'}`;
  return config.customerMode ? (
    <PilotCustomerAccount key={scope} config={config}>
      {(session, controls) => (
        <PilotCatalogueScreen
          config={config}
          customerSession={session}
          customerControls={controls}
        />
      )}
    </PilotCustomerAccount>
  ) : (
    <PilotCatalogueScreen key={scope} config={config} />
  );
}
function PilotCatalogueScreen({
  config,
  customerSession,
  customerControls,
}: {
  config: MobilePilotConfig;
  customerSession?: MobileCustomerSession;
  customerControls?: PilotAccountControls;
}) {
  const s = useMemo(
    () => StyleSheet.create(createReferenceCatalogueStyles(getDemoTheme(config.tenantSlug))),
    [config.tenantSlug],
  );
  const [items, setItems] = useState<readonly PublicPropertyV2[]>([]);
  const [selected, setSelected] = useState<PublicPropertyV2 | null>(null);
  const [phase, setPhase] = useState<'idle' | 'loading' | 'ready' | 'unavailable'>('idle');
  const [location, setLocation] = useState(''),
    [min, setMin] = useState(''),
    [max, setMax] = useState(''),
    [beds, setBeds] = useState('');
  const [total, setTotal] = useState(0),
    [offset, setOffset] = useState(0);
  const [enquiryLocked, setEnquiryLocked] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [purpose, setPurpose] = useState<'rent' | 'sale'>('rent');
  const [period, setPeriod] = useState<'day' | 'week' | 'month' | 'year'>('month');
  const active = useRef<AbortController | null>(null);
  const query = useRef<PublicSearchInput>({});
  const mounted = useRef(true);
  const foreground = useRef(AppState.currentState === 'active' || AppState.currentState === null);
  const startupRead = useRef<PublicSearchInput | null>(null);
  const [restored, setRestored] = useState(false);
  const [storageNotice, setStorageNotice] = useState('Restoring saved search filters…');
  const [searchError, setSearchError] = useState('');
  const searchStore = useMemo(() => createMobilePilotSearchStore(AsyncStorage, config), [config]);
  const preferenceAction = useRef(0);
  const detailRead = useRef<AbortController | null>(null);
  const [detailPhase, setDetailPhase] = useState<'idle' | 'loading' | 'unavailable'>('idle');
  useEffect(
    () =>
      customerSession?.subscribe(() => {
        detailRead.current?.abort();
        detailRead.current = null;
        setDetailPhase('idle');
      }),
    [customerSession],
  );
  async function openSavedProperty(id: string) {
    if (!customerSession || enquiryLocked || !foreground.current) return;
    const scope = customerSession.snapshot(),
      revision = customerSession.revision();
    if (scope.status !== 'ready' || scope.phase !== 'idle') return;
    detailRead.current?.abort();
    active.current?.abort();
    active.current = null;
    setItems([]);
    setPhase('idle');
    const controller = new AbortController();
    detailRead.current = controller;
    setSelected(null);
    setDetailPhase('loading');
    const result = await readMobilePilotProperty(
      config,
      id,
      controller.signal,
      expoFetch as unknown as typeof fetch,
    );
    if (
      !mounted.current ||
      !foreground.current ||
      controller.signal.aborted ||
      detailRead.current !== controller ||
      customerSession.revision() !== revision
    )
      return;
    detailRead.current = null;
    if (result.status === 'found') {
      setSelected(result.property);
      setDetailPhase('idle');
    } else setDetailPhase('unavailable');
  }
  function applyFilters(f: MobilePilotFilters) {
    setLocation(f.location);
    setMin(f.min);
    setMax(f.max);
    setBeds(f.beds);
    setPurpose(f.purpose);
    setPeriod(f.period);
  }
  function search() {
    const filters = { location, min, max, beds, purpose, period };
    const prepared = prepareMobilePilotSearch(filters);
    if (prepared.status !== 'ready') {
      setSearchError(prepared.message);
      return;
    }
    setSearchError('');
    setStorageNotice('Saving search filters…');
    const action = ++preferenceAction.current;
    void searchStore.save(filters).then((saved) => {
      if (mounted.current && preferenceAction.current === action)
        setStorageNotice(
          saved
            ? 'Search filters saved on this device.'
            : 'Filters could not be saved. Search is available for this session.',
        );
    });
    void load(prepared.input);
  }
  function clearFilters() {
    const action = ++preferenceAction.current;
    applyFilters(defaultMobilePilotFilters);
    setSearchError('');
    const prepared = prepareMobilePilotSearch(defaultMobilePilotFilters);
    if (prepared.status === 'ready') void load(prepared.input);
    void searchStore.clear().then((cleared) => {
      if (mounted.current && preferenceAction.current === action)
        setStorageNotice(
          cleared
            ? 'Saved search filters cleared from this device.'
            : 'Saved filters could not be cleared. The current search has been reset.',
        );
    });
  }
  async function load(search: PublicSearchInput) {
    query.current = search;
    if (!foreground.current) {
      setPhase('idle');
      return;
    }
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    query.current = search;
    setPhase('loading');
    setItems([]);
    setSelected(null);
    try {
      const page = await loadMobilePilotCatalogue(
        config,
        { ...search, limit: 20 },
        controller.signal,
        expoFetch as unknown as typeof fetch,
      );
      if (!mounted.current || active.current !== controller || controller.signal.aborted) return;
      setItems(page.items);
      setTotal(page.total);
      setOffset(page.offset);
      setHasMore(page.hasMore);
      setPhase('ready');
    } catch {
      if (mounted.current && active.current === controller && !controller.signal.aborted)
        setPhase('unavailable');
    } finally {
      if (active.current === controller) active.current = null;
    }
  }
  useEffect(() => {
    mounted.current = true;
    foreground.current = AppState.currentState === 'active' || AppState.currentState === null;
    let alive = true;
    startupRead.current = null;
    preferenceAction.current++;
    setRestored(false);
    setSelected(null);
    setItems([]);
    setStorageNotice('Restoring saved search filters…');
    setSearchError('');
    setPhase('idle');
    setDetailPhase('idle');
    void searchStore.load().then((saved) => {
      if (!alive) return;
      const filters = saved.status === 'ready' ? saved.filters : defaultMobilePilotFilters;
      applyFilters(filters);
      setStorageNotice(
        saved.status === 'ready'
          ? 'Saved search filters restored from this device.'
          : saved.status === 'discarded'
            ? 'Incompatible saved filters were cleared. Start a new search.'
            : saved.status === 'unavailable'
              ? 'Saved filters could not be read. Search is available for this session.'
              : '',
      );
      setRestored(true);
      const prepared = prepareMobilePilotSearch(filters);
      if (prepared.status === 'ready') {
        if (foreground.current) void load(prepared.input);
        else startupRead.current = prepared.input;
      }
    });
    // Keep the mounted original enquiry handle while backgrounded. Public result
    // pages may clear, but an uncertain write must not turn into a fresh command.
    const subscription = AppState.addEventListener('change', (state) => {
      foreground.current = state === 'active';
      if (state === 'active' && startupRead.current) {
        const pending = startupRead.current;
        startupRead.current = null;
        void load(pending);
      }
      if (state !== 'active') {
        detailRead.current?.abort();
        detailRead.current = null;
        setDetailPhase('idle');
        active.current?.abort();
        active.current = null;
        setItems([]);
        setPhase('idle');
      }
    });
    return () => {
      alive = false;
      startupRead.current = null;
      mounted.current = false;
      preferenceAction.current++;
      active.current?.abort();
      detailRead.current?.abort();
      detailRead.current = null;
      subscription.remove();
    };
  }, [config, searchStore]);
  const input = (label: string, value: string, change: (v: string) => void, numeric = false) => (
    <View>
      <Text style={s.copy}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        editable={restored}
        onChangeText={change}
        style={s.input}
        keyboardType={numeric ? 'decimal-pad' : 'default'}
      />
    </View>
  );
  const button = (label: string, action: () => void, disabled = false) => (
    <CatalogueButton label={label} onPress={action} disabled={disabled} styles={s} />
  );
  return (
    <SafeAreaView style={s.root}>
      <KeyboardForm>
        <ScrollView
          key={selected?.id ?? 'results'}
          contentContainerStyle={{ padding: 20 }}
          keyboardShouldPersistTaps="handled"
        >
          <Text accessibilityRole="header" style={s.brand}>
            Published homes
          </Text>
          <Text style={s.notice}>
            Synthetic pilot. Listings and enquiries share the web and staff preview. No real stock,
            contact delivery or booking.
          </Text>
          {customerControls?.({
            openProperty: (id) => void openSavedProperty(id),
            navigationBlocked: enquiryLocked || detailPhase === 'loading',
          })}
          {detailPhase === 'loading' ? (
            <Text accessibilityLiveRegion="polite" style={s.notice}>
              Checking current saved property…
            </Text>
          ) : detailPhase === 'unavailable' ? (
            <View>
              <Text accessibilityRole="alert" style={s.error}>
                This saved property is unavailable right now. Refresh your saved list or try again.
              </Text>
              {button('Back to results', () => setDetailPhase('idle'))}
            </View>
          ) : selected ? (
            <>
              {button(
                'Back to results',
                () => {
                  if (!enquiryLocked) setSelected(null);
                },
                enquiryLocked,
              )}
              {enquiryLocked && (
                <Text style={s.notice}>
                  Finish or check the original enquiry before leaving this property.
                </Text>
              )}
              <Text accessibilityRole="header" style={s.title}>
                {selected.title}
              </Text>
              <Text style={s.copy}>{selected.description}</Text>
              <Text style={s.copy}>
                {selected.propertyType} ·{' '}
                {selected.bedrooms === null
                  ? 'Bedrooms not applicable'
                  : selected.bedrooms + ' bedrooms'}
              </Text>
              <Text style={s.copy}>
                Base: {formatKes(kesFromMinor(selected.amountMinor))}
                {selected.rentPeriod ? ' / ' + selected.rentPeriod : ''}
              </Text>
              {selected.pricing.knownMandatory.recurringSubtotal && (
                <Text style={s.copy}>
                  Known mandatory recurring subtotal:{' '}
                  {formatKes(selected.pricing.knownMandatory.recurringSubtotal)}
                </Text>
              )}
              <Text style={s.copy}>
                Known mandatory initial subtotal:{' '}
                {formatKes(selected.pricing.knownMandatory.initialSubtotal)}
              </Text>
              {selected.pricing.hasUnresolvedMandatoryAmounts && (
                <Text style={s.notice}>
                  Some mandatory costs are undeclared or require a quote. These subtotals are
                  incomplete.
                </Text>
              )}
              {selected.pricing.charges.map((charge) => (
                <Text key={charge.id} style={s.copy}>
                  {charge.name}:{' '}
                  {charge.amountStatus === 'known' ? formatKes(charge.amount) : 'Quote required'} ·{' '}
                  {charge.mandatory ? 'Mandatory' : 'Optional'} ·{' '}
                  {charge.classification === 'refundable_deposit' ? 'Refundable deposit' : 'Fee'} ·{' '}
                  {charge.timing === 'one_off' ? 'Once' : 'Per rental period'}
                </Text>
              ))}
              <PublishedPhotoGallery
                key={`${selected.id}:${selected.revision}`}
                config={config}
                property={selected}
              />
              {customerSession && (
                <FavouriteDetail session={customerSession} listingId={selected.id} styles={s} />
              )}
              <SyntheticPropertyEnquiry
                config={config}
                selected={{ property: selected }}
                styles={s}
                onLockChange={setEnquiryLocked}
              />
            </>
          ) : (
            <>
              {!!storageNotice && (
                <Text accessibilityLiveRegion="polite" style={s.notice}>
                  {storageNotice}
                </Text>
              )}
              {!!searchError && (
                <Text accessibilityRole="alert" style={s.error}>
                  {searchError}
                </Text>
              )}
              {input('Location', location, setLocation)}
              <Text style={s.copy}>
                Price basis: {purpose === 'sale' ? 'Sale price' : 'Rent per ' + period}
              </Text>
              {button('For sale', () => setPurpose('sale'), !restored)}
              {(['day', 'week', 'month', 'year'] as const).map((value) => (
                <CatalogueButton
                  key={value}
                  label={'Rent per ' + value}
                  onPress={() => {
                    setPurpose('rent');
                    setPeriod(value);
                  }}
                  styles={s}
                  disabled={!restored}
                />
              ))}
              {input('Minimum price (KES)', min, setMin, true)}
              {input('Maximum price (KES)', max, setMax, true)}
              {input('Exact bedrooms (0 for studio or bedsitter)', beds, setBeds, true)}
              {button('Search published homes', search, phase === 'loading' || !restored)}
              {button('Clear saved search filters', clearFilters, !restored)}
              {phase === 'loading' && (
                <Text accessibilityLiveRegion="polite" style={s.copy}>
                  Loading published homes…
                </Text>
              )}
              {phase === 'unavailable' && (
                <Text accessibilityRole="alert" style={s.error}>
                  Homes could not be loaded. Check the search values and preview connection, then
                  retry.
                </Text>
              )}
              {(phase === 'unavailable' || phase === 'idle') &&
                button('Reload published homes', () => void load(query.current))}
              {phase === 'ready' && (
                <Text accessibilityLiveRegion="polite" style={s.copy}>
                  {total === 0
                    ? 'No matching published homes.'
                    : total +
                      ' matching homes. Showing ' +
                      (offset + 1) +
                      '–' +
                      (offset + items.length) +
                      '.'}
                </Text>
              )}
              {items.map((property) => (
                <View key={property.id} style={s.card}>
                  <Text style={s.title}>{property.title}</Text>
                  <Text style={s.copy}>
                    {formatKes(kesFromMinor(property.amountMinor))}
                    {property.rentPeriod ? ' / ' + property.rentPeriod : ''} ·{' '}
                    {property.propertyType}
                  </Text>
                  {button('View ' + property.title, () => setSelected(property))}
                </View>
              ))}
              {phase === 'ready' &&
                offset > 0 &&
                button(
                  'Previous homes',
                  () => void load({ ...query.current, offset: Math.max(0, offset - 20) }),
                )}
              {phase === 'ready' &&
                hasMore &&
                button('More homes', () => void load({ ...query.current, offset: offset + 20 }))}
            </>
          )}
        </ScrollView>
      </KeyboardForm>
    </SafeAreaView>
  );
}
