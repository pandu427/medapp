# Frontend
Expo Router app targeting web, Android and iOS (Expo SDK 52).

## Install

```bash
cd frontend
npm install
cp .env.example .env
npx expo install --check
```

The Expo SDK packages, including `expo-dev-client`, `expo-location`,
`expo-secure-store`, `expo-print`, and `expo-sharing`, are pinned to versions
compatible with this project's SDK 52.

## Run on Android and iOS

Install Android Studio with an Android SDK/emulator for Android builds. On macOS,
install Xcode and its iOS Simulator for iOS builds. Then run a local native
development build:

```bash
npm run prebuild
npm run run:android
npm run run:ios
```

To build installable development clients through Expo Application Services
(EAS), sign in to your Expo account once and build either platform:

```bash
npx eas-cli login
npx eas-cli build:configure
npm run build:android:dev
npm run build:ios:dev
```

The EAS development profile creates an Android APK and an iOS internal build.
For an iOS Simulator build use `npm run build:ios:simulator`. After installing
the development client on a device, start Metro with `npm run start:dev-client`.
EAS iOS device builds require Apple signing credentials; simulator builds do
not need device provisioning.

The app identifiers in `app.json` are `com.medicalmanagement.app` for both
platforms. Replace them with identifiers owned by your organization before
publishing to app stores.

## Connect a physical device to the backend

Keep the phone and development computer on the same network. The frontend
tries to detect the development computer automatically. If that does not work,
set `EXPO_PUBLIC_API_URL` in `frontend/.env` to the computer's LAN address, for
example `http://192.168.1.20:8000`. Start FastAPI so it accepts LAN connections:

```bash
cd backend
uvicorn app.main:app --host 0.0.0.0 --reload
```

Then scan the QR code from `npm run start:dev-client` using the installed
development build.

This project uses SDK 52. Current Expo Go releases do not run SDK 52 on physical
iPhones, so use the development build above for iOS devices. Expo documents
development builds as the alternative for SDK versions whose older Expo Go
cannot be installed on a physical iOS device.
