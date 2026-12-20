import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';
import { fetch as expoFetch } from 'expo/fetch';
import { randomUUID } from 'expo-crypto';
import { getDemoTheme } from '@realtor/demo';
import type { MobilePilotConfig } from './pilot-catalogue';
import { createMobileCustomerSession, type MobileCustomerSession } from './customer-session';
import {
  requestSyntheticCustomerGrant,
  syntheticCustomerCompanyId,
} from './synthetic-customer-sign-in';
import { createNativeSavedProperties } from './native-saved-properties';
import { NativeSavedProperties } from './NativeSavedProperties';
import { CatalogueButton } from './ReferenceCatalogueButton';
import { FavouriteOperation } from './ReferenceFavourites';
import { createReferenceCatalogueStyles } from './reference-theme';

/** Explicit synthetic account on the current catalogue origin; credentials remain in memory. */
export type PilotAccountNavigation = {
  openProperty: (id: string) => void;
  navigationBlocked: boolean;
};
export type PilotAccountControls = (navigation: PilotAccountNavigation) => ReactNode;
export function PilotCustomerAccount({
  config,
  children,
}: {
  config: MobilePilotConfig;
  children: (
    session: MobileCustomerSession | undefined,
    controls: PilotAccountControls,
  ) => ReactNode;
}) {
  const tenantId = syntheticCustomerCompanyId(config.tenantSlug);
  const session = useMemo(
    () =>
      createMobileCustomerSession(
        {
          mode: 'runtime-customer-v1',
          tenantId,
          apiOrigin: config.apiOrigin,
          allowLoopbackHttp: true,
        },
        expoFetch as unknown as typeof fetch,
      ),
    [tenantId, config.apiOrigin],
  );
  const saved = useMemo(
    () => createNativeSavedProperties(session, undefined, 12000, randomUUID),
    [session],
  );
  const styles = useMemo(
    () => StyleSheet.create(createReferenceCatalogueStyles(getDemoTheme(config.tenantSlug))),
    [config.tenantSlug],
  );
  useSyncExternalStore(session.subscribe, session.revision);
  const state = session.snapshot();
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false),
    [showSaved, setShowSaved] = useState(false);
  const [foreground, setForeground] = useState(
    AppState.currentState === 'active' || AppState.currentState === null,
  );
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (value) => {
      setForeground(value === 'active');
      if (value !== 'active') {
        if (active.current) session.clear();
        active.current?.abort();
        active.current = null;
        setBusy(false);
        setShowSaved(false);
        saved.hide();
      }
    });
    return () => {
      active.current?.abort();
      active.current = null;
      saved.dispose();
      session.clear();
      subscription.remove();
    };
  }, [session, saved]);
  async function signIn(persona: 'a' | 'b') {
    if (active.current || !foreground) return;
    const controller = new AbortController();
    active.current = controller;
    session.clear();
    saved.hide();
    setShowSaved(false);
    setFailed(false);
    setBusy(true);
    const grant = await requestSyntheticCustomerGrant(
      config.apiOrigin,
      tenantId,
      persona,
      controller.signal,
      expoFetch as unknown as typeof fetch,
      true,
    );
    if (active.current !== controller) return;
    const ready = grant ? await session.activate(grant) : false;
    if (active.current !== controller) return;
    active.current = null;
    setBusy(false);
    setFailed(!ready);
  }
  const button = (label: string, act: () => void, disabled = false) => (
    <CatalogueButton label={label} onPress={act} disabled={disabled} styles={styles} />
  );
  const account =
    state.status === 'ready' ? (state.account.customerId.endsWith('13') ? 'A' : 'B') : null;
  const operationPending = state.status === 'ready' && state.phase !== 'idle';
  const controls: PilotAccountControls = ({ openProperty, navigationBlocked }) => (
    <View>
      <Text accessibilityRole="header" style={styles.title}>
        Your account
      </Text>
      <Text style={styles.notice}>
        Synthetic account preview. Saved properties belong to this customer and company.
      </Text>
      {foreground && (
        <>
          <Text accessibilityLiveRegion="polite" style={styles.copy}>
            {busy
              ? 'Signing in to the preview…'
              : account
                ? `Signed in as preview customer ${account}.`
                : 'Choose a preview customer.'}
          </Text>
          {failed && (
            <Text accessibilityRole="alert" style={styles.error}>
              Preview sign-in is unavailable. Try again.
            </Text>
          )}
          {button(
            'Sign in as preview customer A',
            () => void signIn('a'),
            busy || operationPending || account === 'A',
          )}
          {button(
            'Sign in as preview customer B',
            () => void signIn('b'),
            busy || operationPending || account === 'B',
          )}
          {(busy || account) &&
            button(busy ? 'Cancel sign-in' : 'Sign out', () => {
              active.current?.abort();
              active.current = null;
              saved.hide();
              session.clear();
              setShowSaved(false);
              setBusy(false);
              setFailed(false);
            })}
          <FavouriteOperation session={session} styles={styles} />
          {account &&
            !showSaved &&
            button(
              'Your saved properties',
              () => {
                setShowSaved(true);
                void saved.first();
              },
              operationPending,
            )}
          {account && showSaved && (
            <NativeSavedProperties
              controller={saved}
              navigationDisabled={navigationBlocked}
              openProperty={(id) => {
                saved.hide();
                setShowSaved(false);
                openProperty(id);
              }}
              close={() => {
                saved.hide();
                setShowSaved(false);
              }}
            />
          )}
        </>
      )}
    </View>
  );
  return children(foreground ? session : undefined, controls);
}
