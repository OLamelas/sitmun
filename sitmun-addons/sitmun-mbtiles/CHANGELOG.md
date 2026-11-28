# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- **WMTS grid**: A layer downloads from the service's Web Mercator tile matrix set, whatever its name, not only from a set named `EPSG:3857` ([#321](https://github.com/sitmun/sitmun/issues/321)). A set counts only with 256-pixel tiles aligned to the Web Mercator origin, so the IDEIB orthophotos, published only in EPSG:25831, are skipped.
- **Tile limits**: A layer without `TileMatrixLimits` is no longer rejected. The tile range comes from `MatrixWidth` and `MatrixHeight`, clipped to the requested bbox ([#321](https://github.com/sitmun/sitmun/issues/321)).
- **Skipped services**: A WMTS service with no Web Mercator tile matrix set for any requested layer is skipped with a WARN that names the service URL, the layer and the sets it offers. The job writes the other services and ends `COMPLETED`. When no service can be used, the job fails with every reason in its exit description. It used to fail at the first such service with no reason ([#321](https://github.com/sitmun/sitmun/issues/321)).
- **Estimate**: `POST /mbtiles/estimate` uses the same grid choice and skips the same services, so its tile count matches the job. When no service can be used it answers 400 with the reasons. It used to return an empty estimate ([#321](https://github.com/sitmun/sitmun/issues/321)).
