# Changelog

## [Unreleased]

### Changed

- **Dependencies**: XML responses are parsed with `@xmldom/xmldom` 0.8.15 instead of the abandoned `xmldom` 0.6.0, which has open security advisories and no patched release.
- **Language**: The unused `btnLabel.extraInfo`, `btnLabel.mailto`, and `nearme.title` labels are removed from every language file.

### Fixed

- **Android**: Capacitor 8 targets API 36. HTTP calls use `CapacitorHttp`. SQLite is `@capacitor-community/sqlite` 8.1.1 ([touristic-mobile-app#16](https://github.com/sitmun/touristic-mobile-app/pull/16)).
- **Near me / GPS**: Location reads call `Geolocation.requestPermissions`. Denied access opens Android Location settings (not only application details) so GPS can be enabled. `cap sync` registers the Geolocation plugin ([#5](https://github.com/sitmun/touristic-mobile-app/issues/5)).
- **Layout**: Tablet landscape menu icons no longer overlap; tree list titles wrap and descriptions stay visible; toolbar titles ellipsize beside the language select ([#3](https://github.com/sitmun/touristic-mobile-app/issues/3)).

[unreleased]: https://github.com/sitmun/sitmun/compare/legacy/sitmun-application-stack/sitmun-application-stack/1.2.9...HEAD
