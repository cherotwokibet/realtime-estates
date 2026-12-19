import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Image, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { fetch as expoFetch } from 'expo/fetch';
import { type PublicPropertyV2, type PublicSearchInput } from '@realtor/api-client';
import { formatKes, kesFromMinor } from '@realtor/domain';
import { getDemoTheme } from '@realtor/demo';
import { KeyboardForm } from './KeyboardForm';
import { CatalogueButton } from './ReferenceCatalogueButton';
import { createReferenceCatalogueStyles } from './reference-theme';
import { SyntheticPropertyEnquiry } from './SyntheticPropertyEnquiry';
import {
  loadMobilePilotCatalogue,
  mobilePilotPhotoUrl,
  type MobilePilotConfig,
} from './pilot-catalogue';

export function MobilePilotCatalogue({ config }: { config: MobilePilotConfig }) {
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
  async function load(search: PublicSearchInput) {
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
    void load({ purpose: 'rent', period: 'month' });
    // Keep the mounted original enquiry handle while backgrounded. Public result
    // pages may clear, but an uncertain write must not turn into a fresh command.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        active.current?.abort();
        active.current = null;
        setItems([]);
        setPhase('idle');
      }
    });
    return () => {
      mounted.current = false;
      active.current?.abort();
      subscription.remove();
    };
  }, [config]);
  const input = (label: string, value: string, change: (v: string) => void, numeric = false) => (
    <View>
      <Text style={s.copy}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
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
          {selected ? (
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
              {selected.photos.map((photo, index) => {
                const uri = mobilePilotPhotoUrl(config, selected, index);
                return uri ? (
                  <Image
                    key={photo.key}
                    accessibilityLabel={photo.alt}
                    source={{ uri }}
                    style={{ width: '100%', height: 220, marginVertical: 8 }}
                    resizeMode="contain"
                  />
                ) : null;
              })}
              <SyntheticPropertyEnquiry
                config={config}
                selected={{ property: selected }}
                styles={s}
                onLockChange={setEnquiryLocked}
              />
            </>
          ) : (
            <>
              {input('Location', location, setLocation)}
              <Text style={s.copy}>
                Price basis: {purpose === 'sale' ? 'Sale price' : 'Rent per ' + period}
              </Text>
              {button('For sale', () => setPurpose('sale'))}
              {(['day', 'week', 'month', 'year'] as const).map((value) => (
                <CatalogueButton
                  key={value}
                  label={'Rent per ' + value}
                  onPress={() => {
                    setPurpose('rent');
                    setPeriod(value);
                  }}
                  styles={s}
                />
              ))}
              {input('Minimum price (KES)', min, setMin, true)}
              {input('Maximum price (KES)', max, setMax, true)}
              {input('Exact bedrooms (0 for studio or bedsitter)', beds, setBeds, true)}
              {button(
                'Search published homes',
                () =>
                  void load({
                    purpose,
                    ...(purpose === 'rent' ? { period } : {}),
                    ...(location.trim() ? { location: location.trim() } : {}),
                    ...(min ? { min } : {}),
                    ...(max ? { max } : {}),
                    ...(beds ? { beds } : {}),
                  }),
                phase === 'loading',
              )}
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
