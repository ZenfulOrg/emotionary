import {
  getTrackingPermissionsAsync,
  requestTrackingPermissionsAsync,
} from 'expo-tracking-transparency';
import { Platform } from 'react-native';
import { AppEventsLogger, Settings } from 'react-native-fbsdk-next';

import { META_APP_ID } from '@/config';
import { shareAdIdentifiers } from '@/purchases/client';

/**
 * Meta ads measurement (docs/meta-ads-tracking.md).
 *
 * The Meta SDK reports installs and app opens on its own. The app adds the
 * steps of the funnel Meta can optimize for:
 *   onboarding account made -> CompleteRegistration
 *   onboarding finished     -> TutorialCompletion
 *   purchase started        -> InitiatedCheckout
 * Purchases, trials and renewals go to Meta from RevenueCat's server, so they
 * are counted once, even when they happen with the app closed.
 *
 * Nothing personal goes to Meta: no email, name or account id.
 *
 * iPhone: Apple's tracking prompt is asked once, after onboarding. Meta gets
 * the advertising id only from people who allow it; everyone else still
 * counts in Meta's aggregated (AEM) results.
 */

const enabled = () => META_APP_ID.length > 0 && (Platform.OS === 'ios' || Platform.OS === 'android');

let started = false;

/** Starts the SDK once per launch. Never throws. */
export async function startMetaAds(): Promise<void> {
  if (!enabled() || started) return;
  started = true;
  try {
    if (Platform.OS === 'ios') {
      const { granted } = await getTrackingPermissionsAsync();
      await Settings.setAdvertiserTrackingEnabled(granted);
    }
    Settings.initializeSDK();
    await linkPurchases();
  } catch {
    // Meta unavailable (simulator, offline): ads measurement only.
  }
}

/**
 * Asks Apple's tracking question once (iPhone), right after onboarding or on
 * the next launch for people who finished onboarding before this build.
 * Android has no such prompt. Never throws.
 */
export async function askToTrack(): Promise<void> {
  if (!enabled() || Platform.OS !== 'ios') return;
  try {
    const current = await getTrackingPermissionsAsync();
    if (current.status !== 'undetermined') return;
    const { granted } = await requestTrackingPermissionsAsync();
    await Settings.setAdvertiserTrackingEnabled(granted);
    await linkPurchases();
  } catch {
    // Prompt unavailable: Meta keeps aggregated results only.
  }
}

/**
 * Lets RevenueCat send purchases to Meta for the same device: Meta's
 * anonymous app id, plus the advertising id where the person allowed it
 * (RevenueCat only reads the IDFA when tracking is authorized).
 */
async function linkPurchases(): Promise<void> {
  const anonymousId = await AppEventsLogger.getAnonymousID();
  await shareAdIdentifiers(anonymousId);
}

export type MetaStep = 'registration' | 'onboarding_done' | 'checkout';

/** Funnel steps Meta can optimize campaigns for. Never throws. */
export function logMetaStep(step: MetaStep, params: Record<string, string | number> = {}): void {
  if (!enabled()) return;
  try {
    const events = AppEventsLogger.AppEvents;
    const name =
      step === 'registration'
        ? events.CompletedRegistration
        : step === 'onboarding_done'
          ? events.CompletedTutorial
          : events.InitiatedCheckout;
    AppEventsLogger.logEvent(name, params);
  } catch {
    // Ads measurement only.
  }
}
