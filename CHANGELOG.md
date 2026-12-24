# Changelog

All notable changes to this project will be documented in this file.

## [1.0.5] - 2026-12-24

### Security & Dependencies
- Replaced unmaintained `abstract-things` and `tinkerhub-discovery` dependencies with lightweight local implementations in `src/miio/lib/thing.js` and `src/miio/lib/local-discovery.js`.
- Eliminated all remaining High-severity Socket.dev alerts, the transitive `debug@3.2.6` ReDoS vulnerability (`GHSA-gxpj-cx7g-858c`), deprecated `appdirectory`, and ~50 legacy transitive dependencies.

## [1.0.4] - 2026-12-24

### Security & Dependencies
- Upgraded `semver` to `^7.8.6` to fix ReDoS vulnerability (`CVE-2026-137201` / `GHSA-rfgr-cjwv-66j6`).
- Replaced `deep-equal` with Node.js built-in `util.isDeepStrictEqual` in `src/miio/lib/device.js`, removing ~35 transitive dependencies and their Socket.dev alerts.
- Restored `devDependencies` in `package.json` to match `package-lock.json`.
- Updated the unrecognized-device issue log message in `DeviceManager` to reference `ozturkergin/homebridge-roborock`.

## [1.0.3] - 2026-12-23

### Fixed
- Removed non-standard `FilterChangeIndication` and `FilterLifeLevel` characteristics from the main `Switch`/`Fan` service in `CareService` for strict HAP compliance, eliminating `@homebridge/hap-nodejs` startup warnings while keeping all four dedicated `FilterMaintenance` services intact.

## [1.0.2] - 2026-05-21

### Fixed
- Cached firmware version and serial number in ProductInfo after first query to eliminate redundant network calls.
- Switched all passive HomeKit onGet handlers from info level to debug level to prevent Homebridge log pollution.
- Fixed a pre-existing TypeScript type error in `DeviceManagerMock`.

## [1.0.1] - 2026-05-08

### Fixed
- Added a device handshake process at startup to prevent annoying "Not connected yet" error logs and Homebridge characteristic warnings.
- Graceful handling of connection lag when reading device state.
- Updated package name in tests and entry point.
