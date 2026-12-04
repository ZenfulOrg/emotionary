/* global jest */
// Native storage isn't available under Jest; components that track events
// reach it through the user store and the install id.
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

// Meta ads SDK and Apple's tracking prompt are native only.
jest.mock('react-native-fbsdk-next', () => {
  const sdk = require('react-native-fbsdk-next/jest/mocks').default;
  sdk.Settings.setAdvertiserTrackingEnabled = jest.fn(async () => true);
  return sdk;
});
jest.mock('expo-tracking-transparency', () => ({
  getTrackingPermissionsAsync: jest.fn(async () => ({ status: 'undetermined', granted: false, canAskAgain: true })),
  requestTrackingPermissionsAsync: jest.fn(async () => ({ status: 'granted', granted: true, canAskAgain: false })),
}));
