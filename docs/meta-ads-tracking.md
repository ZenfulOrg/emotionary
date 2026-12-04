# Meta ads tracking

How the app reports Meta (Facebook and Instagram) ad results, so campaigns can
be measured and optimized for signups and purchases.

## Accounts

| What | Value |
| --- | --- |
| Business portfolio | Emotionary (1844135413504634) |
| Ad account | Emotionary (2039866396706147) |
| Meta app | "Emotionary", app id 1197983309323917, use case "Create & manage app ads with Meta Ads Manager", contact support@emotionarybook.com |
| App id / client token | `META_APP_ID` in `src/config.ts` and the `react-native-fbsdk-next` entry in `app.json` |

Keep this separate from the Zenfulnote, Zenfulcove and ThoughtSpace apps and
ad accounts in the same Meta login.

## What is reported

| Moment | Meta event | Sent by |
| --- | --- | --- |
| Install, app open | `fb_mobile_activate_app` (automatic) | Meta SDK in the app |
| Account made during onboarding | `CompleteRegistration` | `logMetaStep('registration')` |
| Onboarding finished | `CompleteTutorial` | `logMetaStep('onboarding_done')` |
| Tapped Subscribe on the paywall | `InitiatedCheckout` | `logMetaStep('checkout')` |
| Trial started, purchase, renewal, cancellation, refund | `StartTrial`, `Subscribe`, `Purchase` | RevenueCat's Meta Ads integration (server side) |

Purchases are only sent by RevenueCat, never by the app, so they are counted
once and still count when a trial converts while the app is closed. The app
gives RevenueCat Meta's anonymous id (`Purchases.setFBAnonymousID`) and the
device ids (`Purchases.collectDeviceIdentifiers`) so RevenueCat's events match
the ad click.

Nothing personal goes to Meta from the app: no email, name or account id.

## iPhone tracking prompt (App Tracking Transparency)

Apple's "Allow Emotionary to track your activity?" question is asked once:

- right after onboarding finishes, or
- on the first launch of this build for people who finished onboarding before.

People who allow it give Meta the advertising id (better matching). People who
decline are still counted in Meta's aggregated iPhone results (AEM and
SKAdNetwork, ids added by the SDK's config plugin). Android has no prompt.

## One-time setup outside the code

Done on December 4, 2026:

- App id and client token are in `src/config.ts` and `app.json`.
- iOS platform: bundle id `com.nowdrops.emotionary`, App Store id 6803190171.
  Android platform: Google Play, package `com.emotionary.app`, class
  `com.emotionary.app.MainActivity`.
- Meta's own automatic purchase logging is OFF on iOS and Android, because
  RevenueCat sends purchases. Leave it off, or purchases count twice.
- Ad account 2039866396706147 is an authorized ad account of the app.
- Privacy policy, terms and account deletion URLs (emotionarybook.com), category
  Education.

Still to do:

4. Publish the Meta app (Publish page), so events from real users are accepted.
5. RevenueCat (project Emotionary): Integrations, Meta Ads. Paste the Meta app id
   and the app secret, map trial start to `StartTrial`, initial purchase to
   `Subscribe` / `Purchase`.
6. App Store Connect, App Privacy: Device ID and Product Interaction are now
   "Used to track you" (third party advertising). Update before submitting.
7. Privacy policy (website and in app): say that install and signup events are
   shared with Meta for ad measurement, and that iPhone users choose with the
   tracking prompt.

## Checking it works

- Events Manager, the Emotionary app dataset, Test events: open a debug build
  and finish onboarding; `CompleteRegistration` and `CompleteTutorial` appear
  within a minute.
- RevenueCat, Integrations, Meta Ads: the event log shows sandbox purchases
  sent to Meta.
