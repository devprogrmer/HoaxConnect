# HoaxConnect Android (development shell)

This independent Android module is an honest starting point, not a VPN client.
Open `android/` in Android Studio with JDK 17 and Android SDK 36, then build
`app`. Gradle 8.13 or newer is required for the pinned AGP 8.13.0. A Gradle
wrapper is not checked in; generate it with a trusted local Gradle installation.

There is no auth, WireGuard engine, VpnService, routing, payment or production
build yet. The application shows development status only. Never distribute it
as an operational VPN. See `docs/ANDROID_HANDOFF.md` for the implementation
sequence and acceptance gates.
