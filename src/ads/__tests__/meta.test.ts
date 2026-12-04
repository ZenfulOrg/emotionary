import { getTrackingPermissionsAsync, requestTrackingPermissionsAsync } from 'expo-tracking-transparency';
import { Platform } from 'react-native';
import { AppEventsLogger, Settings } from 'react-native-fbsdk-next';

jest.mock('@/config', () => ({ META_APP_ID: '1234567890' }));
jest.mock('@/purchases/client', () => ({ shareAdIdentifiers: jest.fn(async () => {}) }));

const { shareAdIdentifiers } = jest.requireMock('@/purchases/client') as { shareAdIdentifiers: jest.Mock };

function load() {
  let meta!: typeof import('../meta');
  jest.isolateModules(() => {
    meta = require('../meta');
  });
  return meta;
}

const setOS = (os: 'ios' | 'android') => Object.defineProperty(Platform, 'OS', { value: os, configurable: true });

beforeEach(() => {
  jest.clearAllMocks();
  (AppEventsLogger.getAnonymousID as jest.Mock).mockResolvedValue('anon-1');
});

describe('startMetaAds', () => {
  it('starts the SDK once and hands RevenueCat the Meta anonymous id', async () => {
    setOS('android');
    const meta = load();
    await meta.startMetaAds();
    await meta.startMetaAds();
    expect(Settings.initializeSDK).toHaveBeenCalledTimes(1);
    expect(shareAdIdentifiers).toHaveBeenCalledWith('anon-1');
  });

  it('on iPhone, tells Meta whether tracking was allowed before starting', async () => {
    setOS('ios');
    (getTrackingPermissionsAsync as jest.Mock).mockResolvedValueOnce({ status: 'denied', granted: false });
    await load().startMetaAds();
    expect(Settings.setAdvertiserTrackingEnabled).toHaveBeenCalledWith(false);
    expect(Settings.initializeSDK).toHaveBeenCalled();
  });
});

describe('askToTrack', () => {
  it('asks once on iPhone and passes the answer on', async () => {
    setOS('ios');
    await load().askToTrack();
    expect(requestTrackingPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(Settings.setAdvertiserTrackingEnabled).toHaveBeenCalledWith(true);
    expect(shareAdIdentifiers).toHaveBeenCalledWith('anon-1');
  });

  it('does not ask again once answered', async () => {
    setOS('ios');
    (getTrackingPermissionsAsync as jest.Mock).mockResolvedValueOnce({ status: 'granted', granted: true });
    await load().askToTrack();
    expect(requestTrackingPermissionsAsync).not.toHaveBeenCalled();
  });

  it('never asks on Android', async () => {
    setOS('android');
    await load().askToTrack();
    expect(getTrackingPermissionsAsync).not.toHaveBeenCalled();
    expect(requestTrackingPermissionsAsync).not.toHaveBeenCalled();
  });
});

describe('logMetaStep', () => {
  it('maps funnel steps to Meta standard events', () => {
    setOS('android');
    const meta = load();
    const events = AppEventsLogger.AppEvents;
    meta.logMetaStep('registration');
    meta.logMetaStep('onboarding_done');
    meta.logMetaStep('checkout', { content_id: 'yearly' });
    expect(AppEventsLogger.logEvent).toHaveBeenNthCalledWith(1, events.CompletedRegistration, {});
    expect(AppEventsLogger.logEvent).toHaveBeenNthCalledWith(2, events.CompletedTutorial, {});
    expect(AppEventsLogger.logEvent).toHaveBeenNthCalledWith(3, events.InitiatedCheckout, { content_id: 'yearly' });
  });
});
