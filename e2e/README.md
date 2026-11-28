# SITMUN root end-to-end tests

Browser E2E against backend-core. The default database is in-memory H2. No Docker Compose.

## Coverage

`pnpm run e2e`, `e2e:viewer`, `e2e:mia-cross`, `e2e:application-contact`, `e2e:first-run`, `e2e:mobile:web`, and `e2e:mobile:android` bind backend port 18080. Run one at a time.

### Admin (`pnpm run e2e`)

- Admin UI login (`/#/login` → `/#/dashboard`)
- Language chrome on login: cleared `lang` follows the browser language, then `language.default`. The `login` project browser maps to `en`, which matches the seeded default. The open menu shows API endonyms. There is no language field on the login form (`e2e/admin/language-chrome.spec.ts`, project `login`)
- Role form **Details**: validation, create, edit, reload persistence (relation tabs not exercised)
- User form **Details**: validation, create, edit, reload persistence (relation tabs not exercised)
- User form **Roles per Territory** add dialog: for `admin` (assignments 10000-10002, all role 10001) the role picker lists `Role 1` and `Role 2`, whose ids match assignment ids ([#386](https://github.com/sitmun/sitmun/issues/386); `e2e/admin/forms/user-form.spec.ts`, project `admin-forms`)
- User form **Positions**: `Valid from` immediately before `Valid until` (ES `Fecha de alta` / `Fecha de baja`); empty `createdDate` is Not set / No informada; empty `expirationDate` is Active; Alta and Baja edit persist; Position name text edit persist; inclusive last-day tooltip; hidden for `public`; pre-2000 Alta cell; viewer cannot write Alta; 20-row open under 3s ([sitmun-admin-app#462](https://github.com/sitmun/sitmun-admin-app/issues/462); `e2e/admin/forms/user-positions.spec.ts`, project `admin-forms`)
- Territory form **Details**: validation, create (with type), edit, reload persistence (relation tabs not exercised)
- Tree form **Details** SVG local-file persist and touristic **Tree structure** node Appearance SVG persist: picker `accept` includes `.svg`; POST/PUT stores `data:image/svg+xml;base64,...` without raster scaling; reload preview stays SVG ([sitmun-admin-app#330](https://github.com/sitmun/sitmun-admin-app/issues/330); `e2e/admin/forms/tree-svg-image.spec.ts`, project `admin-forms`)
- Layers form **Details**: validation, create, reload persistence; Feature Information character-count must not throw `raw.split` beside the queryable-layers CSV validator (`e2e/admin/forms/layers-form.spec.ts`, project `admin-forms`)
- Layers form relation tabs: opening Details must not GET `/cartographies/{id}/availabilities|permissions|treeNodes`; those association requests fire only after the matching tab is selected ([#41](https://github.com/sitmun/sitmun-application-stack/issues/41); same spec)
- Service form type list offers only `WMS`, `WFS`, and `WMTS` (`e2e/admin/forms/service-type-options.spec.ts`, project `admin-forms`, [sitmun-application-stack#101](https://github.com/sitmun/sitmun-application-stack/issues/101))
- Service form Get Metadata: MapServer-style URL with existing `?map=` POSTs `helpers/capabilities` JSON (`url` is the form endpoint, `type` is WMS); backend adds GetCapabilities (intercepted stub; no live ICGC); no «saved» toast follows the lookup ([#391](https://github.com/sitmun/sitmun/issues/391)) (`e2e/admin/forms/service-capabilities-mapserver.spec.ts`, project `admin-forms`)
- Service form layer registration: a WMS layer with three styles (intercepted capabilities stub) registered from the Layers tab stores all three styles, each `POST /api/cartography-styles` 2xx ([#384](https://github.com/sitmun/sitmun/issues/384); `e2e/admin/forms/service-layer-styles.spec.ts`, project `admin-forms`)
- Service form WFS capabilities, against the backend and the `/wfs` path of the WMS stub (no browser interception): **Get Metadata** fills name and description from `ows:ServiceIdentification`, and the **Feature types** tab lists `e2e_wfs_point`; `POST helpers/capabilities` with `type` WFS answers 200 ([#382](https://github.com/sitmun/sitmun/issues/382); `e2e/admin/forms/service-capabilities-wfs.spec.ts`, project `admin-forms`)
- Layer form **Feature information** → **Load properties from the service** on a WFS layer whose DescribeFeatureType schema has no `xsd:` prefix (the stub's `/wfs-inspire`): the helper answers 200 and the grid lists `code`, `place`, and `geom` ([#419](https://github.com/sitmun/sitmun/issues/419); `e2e/admin/forms/layer-feature-type-schema.spec.ts`, project `admin-forms`)
- Task lists filtered by type: **Tarea → Localizador** requests `type.id=4` and lists only locator tasks; a basic task such as Attribution is not listed ([#372](https://github.com/sitmun/sitmun/issues/372); `e2e/admin/forms/task-type-filter.spec.ts`, project `admin-forms`)
- More info advanced parameters mapped before saving: a parameter row added on **Parameters** (not yet saved) can be mapped to the included query task, on an existing MIA and on a new one; one save stores the mapping ([#373](https://github.com/sitmun/sitmun/issues/373); `e2e/admin/forms/mia-unsaved-parameters.spec.ts`, project `admin-forms`)
- Layers list delete: create via form, search, grid delete → `DELETE /api/cartographies/{id}` **204** and GET **404** (`e2e/admin/forms/layers-list-delete.spec.ts`, project `admin-forms`)
- Plantilla dry-run: ADMIN `POST /api/tasks/template/preview` and `/execute-child` without required `appId`/`terId` (`e2e/admin/forms/template-execute-child.spec.ts`, project `admin-forms`)
- Plantilla nested preview-only: create nested A→B, assert admin preview / execute-child panel contains B’s marker (`e2e/admin/forms/template-nested-preview.spec.ts`, project `admin-forms`)
- Plantilla query-table `data-sitmun-each`: visual TipTap edit keeps the attribute and ADMIN preview still expands row cells ([sitmun-admin-app#441](https://github.com/sitmun/sitmun-admin-app/issues/441); `e2e/admin/forms/template-table-each-preview.spec.ts`, project `admin-forms`)
- Plantilla TipTap attribute mustaches: visual mustache `img` is a placeholder (`[data-sitmun-mustache-media="img"]`, no `img[src*="{{"]`); `src`/`href` stay literal after visual sibling edit + ADMIN preview; no-edit exact `templateHtml`; edited div/bare-table/authored-link shapes; attribute-safe unresolved `{{#APP_NAME}}` preview (`e2e/admin/forms/template-attr-mustache-preview.spec.ts`, project `admin-forms`)

- Plantilla role and territory tabs: assigning a role and a territory on the task form persists after reload ([sitmun-admin-app#467](https://github.com/sitmun/sitmun-admin-app/issues/467); `e2e/admin/forms/template-task-relations.spec.ts`, project `admin-forms`)
- SQL query task: **Probar** is off until the task is saved and again after an edit, with a save-first hint; **Formatear** keeps `#{USER_NAME}` and inserts line breaks; an empty result shows the no-rows text; the bound-values grid shows the position and the typed value; a Provided parameter shows its stored value and has no client input; Límite 2 and Desplazamiento 1 page only the second run; an unused parameter keeps **Probar** disabled; an unknown table fails both runs and shows Error (`e2e/admin/forms/task-query-test.spec.ts`, project `admin-forms`)
- More Info Advanced **Details**: validation, create with cartography + included query child 10038, layout update persistence; cartography open-in-new; deep route `/#/tasks/10042/16`; Parameters `app-relation-grid` add + reload persist; child parameter mapping UI round-trip + persists across a subsequent Parameters save; orphan `childTaskParameters` keys dropped on save; Add mapping disabled when included child has no parameters; ADMIN `POST /api/tasks/template/more-info-advanced/render` for seeded parent 10042 (`e2e/admin/forms/mia-form.spec.ts`, project `admin-forms`)
- Cartography collection: ADMIN `GET /api/cartographies?size=10000` returns 200 (Boot 4.1.2 / Hibernate 7 EntityGraph+styles bag regression that blanked MIA cartography autocomplete) (`e2e/admin/forms/cartography-list.spec.ts`, project `admin-forms`)
- Language default change: Set as Default preview dialog cancel leaves `language.default` unchanged; raw config PUT cannot freely replace it (`e2e/admin/forms/language-default.spec.ts`)
- Language enabled/order: disable/reorder a non-default language, assert login chrome omits it, restore (`e2e/admin/forms/language-order.spec.ts`)
- Literal translations grid CRUD (not `app-relation-grid`; no CSV): create row and reload persists (`e2e/admin/forms/literal-translation-form.spec.ts`)
- Templates + `language.default` i18n cluster (`e2e/admin/forms/template-default-language.spec.ts`, project `admin-forms`): enroll `<t>` on save with DB default as `sourceLanguage` (UI lang may differ); preview self-translation / translated / opaque-key fallback; Templates still load after default change; HTML/`sourceLanguage` stable; continuity seed for new default; enabled-only create dialog; CSV may import a disabled `source_language` (generated CSV is written to the OS temp dir); soft client-config task-name overlay check
- Nested Plantilla literal preview (`e2e/admin/forms/template-nested-preview.spec.ts`): child `<t>` + Catalan value appears in parent preview for `lang=ca`

### Viewer (`pnpm run e2e:viewer`)

- Language chrome on `/auth/login`: cleared `language` → closed ISO left of hamburger; open endonyms; no language entries in the hamburger menu (`e2e/viewer/language-chrome.spec.ts`, project `viewer-public`)
- Public access: dashboard configuration plus `403` for private profile `1/1` and its secured WMS
- Public access: eligible vs blocked point-of-contact email on applications 2 and 3 (institution always shown when set)
- Password access: dedicated regular user login, private profile, proxy token persistence, and secured WMS through proxy
- Password access: session cookie refresh after login and reload; mixed cargos stay signed in; zero live cargos are kicked on `/authenticate/refresh` ([sitmun-backend-core#264](https://github.com/sitmun/sitmun-backend-core/issues/264); `e2e/viewer/password-access.spec.ts`)
- Password access: expired `UserPosition` cargo is omitted from the territory list and its profile is `403` while login still succeeds; `expirationDate` equal to today and null `createdDate` stay listed; an active parent grant still expands children ([sitmun-backend-core#184](https://github.com/sitmun/sitmun-backend-core/issues/184); `e2e/viewer/password-access.spec.ts`, project `viewer-password`)
- Password access: `/user/profile` cargo table matches admin Positions copy (EN Valid from / Valid until, Not set / Active; ES Fecha de alta / Fecha de baja, No informada / Activo) ([sitmun-viewer-app#177](https://github.com/sitmun/sitmun-viewer-app/issues/177); `e2e/viewer/profile-positions.spec.ts`, project `viewer-password`)
- Layer catalog (`viewer-catalog`): radio folder children render native radios; `loadData` folders get a visible load control (checkbox, or radio when the folder is radio; title expand-only); non-radio cartography leaves get `sitmun-lcat-leaf-load` checkboxes (toggle work layer); child radios still work when `loadData` is off; queryable leaves show `.sitmun-lcat-gfi` after select when setup enables `queryableActive` + layer `queryableFeatureEnabled` (meta stamp asserted when SITNA renders info); row geometry asserts fixed 18px select/GFI controls when present (no empty spacers), level-stamped inset (`data-sitmun-lcat-level` 0/1/2…), nest step = type-icon width (16px, parent pad cancelled on nested `ul`), vertical centers, and meta ≥18×18 hit box; visible Capas disponibles rows stamp alternating `data-sitmun-lcat-zebra`; folder titles stay roman under `tc-checked`. Capas trash-then-clear after partial remove is asserted in viewer Jest (`layer-catalog-control.handler`). Playwright covers Capas row after radio load, out-of-scale `#777777` path color (#92), WLM/LCAT non-overlap and runtime tools-panel splitters (#142), map-chrome stacking at 480/768/1024 (#135), and the Capas more-button chevron (› / ‹) after expand and collapse (#172); stub serves GetMap PNG and GetMap OnlineResource (rewritten by proxy) so Capas rows are not cleared by TILELOADERROR. A seeded WFS leaf checkbox adds a working layer, the Capas row shows a legend swatch, and a feature click shows only the admin INFO include list in order with the translated label ([sitmun-application-stack#91](https://github.com/sitmun/sitmun-application-stack/issues/91)).
- Map legend (`viewer-legend`): after loading a stubbed catalog leaf, Capas shows capabilities `LegendURL` imagery and the Legend task shows symbology when the stub denies `DescribeLayer` and fails `/wms` GetLegendGraphic (DiBa/ArcGIS-style #164); the same entry folds its symbol rows from the catalog heading without replacing the legend markup; setup enables `sitna.legend` task-availability
- No base map (`viewer-basemap`): basemap selector option `sitmun-no-base-map` clears raster basemap to a white viewport while a catalog leaf stays visible (#167); setup enables `sitna.basemapSelector` task-availability
- Overview map WMTS (`viewer-overview`): the profile is rewritten so the first background is layer `orto` of the WMTS stub (`e2e:wmts-stub`, port 18094) with `matrixSet` and `format`; the overview map must not log `Layer 'orto' not found` ([#388](https://github.com/sitmun/sitmun/issues/388)). Routes through `context.route`, which in Chromium also sees the viewer service worker's profile request
- Overview map through the proxy (`viewer-overview`): opening the overview must send its GetMap to the secured WMS with the proxy token, so no proxied GetMap answers 403 and no «configuration issue» warning appears ([#421](https://github.com/sitmun/sitmun/issues/421))
- Broken WMTS background (`viewer-broken-background`): the profile gets a WMTS background from the stub without `matrixSet`, with a layer the stub does not offer, or on its Web Mercator layer `merc` ordered first; the map still loads, the seeded backgrounds stay base layers with a working one active, and a warning names the skipped one ([#380](https://github.com/sitmun/sitmun/issues/380); `e2e/viewer/broken-background.spec.ts`)
- Scale controls (`viewer-scale`): the profile is rewritten to include `sitna.scale` and `sitna.scaleBar` next to the seeded scale selector; no two of the three overlap, the scale bar's label is on top, and there is no «Configuration conflict» warning ([#374](https://github.com/sitmun/sitmun/issues/374); `e2e/viewer/scale-controls.spec.ts`)
- Share link 3D camera (`viewer-share-3d`): a `mapState` link saved with the 3D view open reopens in 3D with the saved camera position and heading/pitch; one saved in the flat view stays flat ([#175](https://github.com/sitmun/sitmun/issues/175); `e2e/viewer/share-3d-camera.spec.ts`). Needs WebGL in the browser and the API-SITNA 3D terrain.
- Print preview (`viewer-print`): 1600×700 window; A4 landscape map becomes 1040×704 and A4 portrait 712×1034 while `tc-ctl-prnmap-printing` is set, then returns to window size ([sitmun-viewer-app#160](https://github.com/sitmun/sitmun-viewer-app/issues/160)); at 1276×650, 800, 960, and 1080 a portrait A4 page stays 1034px tall and the wheel brings its bottom into the window ([sitmun-viewer-app#181](https://github.com/sitmun/sitmun-viewer-app/issues/181)); at 1276, 1600, and 1920×1080 the preview buttons stay on the page and the header menu still opens ([sitmun-viewer-app#182](https://github.com/sitmun/sitmun-viewer-app/issues/182)); setup enables `sitna.printMap` and drops seed `div: "print"` / external logo
- GetFeatureInfo include list plus more-info (`viewer-gfi-fields`): profile for Toponímia (`34_TOPO_TX`, cartography 10006) gets a `sitmun.moreInfo` URL task whose placeholder reads `id`, then three field-list cases. One listed field (`name` → Place) keeps Place and the task row, uses omitted `id` in the link, and hides the `id` header. An empty list keeps the original properties plus the more-info row. Two listed fields where one name misses the feature keep both rows (blank cell for the miss), hide unlisted headers, and still show the more-info link (`e2e/viewer/gfi-field-list.spec.ts`). With the Toponímia tree node's `queryableActive` set to false in the profile and the cartography still queryable, Capas shows no GFI toggle and identify at the map center sends no `34_TOPO_TX` GetFeatureInfo and shows no attribute table. With the node left queryable, turning the Capas GFI toggle off also stops that GetFeatureInfo ([#377](https://github.com/sitmun/sitmun/issues/377); `e2e/viewer/gfi-node-consultable.spec.ts`).
- SQL query binding (`viewer-sql-query`): a disposable SQL task on connection 90 rejects an undeclared key, binds `#{TERR_ID}` and a quoted `#{USER_NAME}`, expands `IN (#{MUN_INES})`, ignores a client value for a Provided parameter, rejects a missing mandatory value, returns 200 for a missing optional value, cuts 1001 rows to 1000 with `X-SITMUN-Truncated: true`, and rejects `limit=-1` (`e2e/viewer/sql-query-binding.spec.ts`).
- Operation-scoped parameters (`viewer-parameters`): on proxied service 3 and cartography 4, a WMS row is on GetMap and GetFeatureInfo, GETMAP is only on GetMap, and INFO is only on GetFeatureInfo. The layer WMS row is on both; the layer INFO row is only on GetFeatureInfo. The stub `GET /last-query` is the upstream oracle (`e2e/viewer/parameter-scope.spec.ts`).
- HTML GetFeatureInfo embed (`viewer-gfi`): `e2e/viewer/gfi-html-embed.spec.ts` loads the viewer origin, then nested `iframe`s against the WMS stub. Playwright `frame.url()` is the oracle. `/embed/allow` (no `X-Frame-Options`) commits `http://127.0.0.1:18093/embed/allow`. `/embed/deny` (`X-Frame-Options: DENY`) does not. Same-origin `location.href` is not used. Chromium opaque error documents can throw `SecurityError` for both outcomes. Jest covers hide/load/probe ([sitmun-viewer-app#169](https://github.com/sitmun/sitmun-viewer-app/issues/169)).
- More Info Advanced (`viewer-mia`): profile includes `sitna.moreInfoAdvanced` + type-16 parent on Toponímia (seed parent 42 includes query child 38); synthetic FeatureInfo `responseCallback` opens `.sitmun-mia-popup-overlay` and `POST /api/tasks/template/more-info-advanced/render` carries `appId`/`terId` body plus `lang` query ([sitmun-viewer-app#162](https://github.com/sitmun/sitmun-viewer-app/pull/162)); also asserts live backend render, overlay error on 500, close, multi-feature GFI re-render (`selectMiaGfiFeature`), and deferred-route races (late first identify must not overwrite a newer one; close-during-load ignores late fulfill); setup enables MIA + featureInfo task-availability. Shared helpers live in `e2e/viewer/helpers/mia.ts`.
- Local Basic-auth upstream stub (plus unauthenticated `/legend` PNG for #164); capabilities advertise `GetFeatureInfo` `application/json` so SITNA sets `INFO_FORMAT`; GetFeatureInfo for layer `34_TOPO_TX` returns JSON FeatureCollection (XML fixture fallback). Production Liquibase is not modified.

### MIA cross (`pnpm run e2e:mia-cross`)

Starts admin, viewer, proxy, and the WMS stub on one H2.

- TipTap Plantilla HTML marker + CSV Catalan literal → simulated GFI → overlay (`e2e/mia-cross/mia-template-viewer.spec.ts`)
- Overlay type-17 PDF export: disposable document-export task, `.sitmun-mia-download-bar`, `POST /api/tasks/template/export` PDF + filename (`e2e/mia-cross/mia-template-viewer.spec.ts`). H2 `bootRun` loads the test changelog (shipped master, then fixture rows in the 10000 band). Task type 17 is already in the shipped seed.
- Enroll-on-save `<t>` → API translation for UI lang → overlay; same value after `language.default` change; enroll-only opaque-key fallback in overlay (`e2e/mia-cross/mia-template-viewer.spec.ts`)
- MIA parameter mapping feature attr → Plantilla `$param` in overlay (`e2e/mia-cross/mia-mapping.spec.ts`)
- Nested Plantilla A→B composition in viewer overlay; nested child `<t>` + Catalan value in overlay for UI lang (`e2e/mia-cross/mia-nested-viewer.spec.ts`)
- Public-user MIA render on temporarily public app `10001/10001` (`e2e/mia-cross/mia-public-viewer.spec.ts`)
- Public-user overlay PDF export on the same public map (`e2e/mia-cross/mia-public-viewer.spec.ts`)
- Map-click GetFeatureInfo through stub → live MIA overlay (`e2e/mia-cross/mia-gfi-click.spec.ts`; strict overlay, no silent simulate fallback). Simulated GFI is a separate named test in the same file; other specs still use simulate for speed.
- IDE Menorca `tu007rts_ccavalls` (tree node 12094 / GEO 1304): Capas GFI → MIA Plantilla with JDBC SQL sections (languages/territories/GFI-echo) and `nomruta` → `$featureName` (`e2e/mia-cross/mia-solrustic-gfi.spec.ts`). H2 loads `e2e/fixtures/20_menorca_solrustic_mia_e2e.yaml` after the fixture rows. App 12 and territory 4 stay; role, tree, background, and cartography foreign keys use the 10000 band.

**Outside this harness:** TipTap full toolbar matrix, binary child handling, filtrable columns, Docker profile Liquibase salvage. When the UI language is blank, the viewer omits `lang` and the backend resolves it.

### First run (`pnpm run e2e:first-run`)

Own H2 database (`SITMUN_E2E_FIRST_RUN=1` clears the admin password). Admin on 4300 and backend on 18080. Do not run it beside another suite.

- Browser locale `es-ES` and an empty `lang` open the Spanish welcome step before login. Choosing a language shows Spanish selected (`e2e/admin/first-run.spec.ts`)
- Saving Catalan plus a new password returns to login, rejects `admin`, and accepts the new password on a dashboard with no wizard and no banner, and the Catalan toolbar badge

### Application contact (`pnpm run e2e:application-contact`)

- Shared one-backend suite: admin sets `responsibleInstitutionName` on application 2, reload persists, viewer public dashboard shows the value in application details
- Starts admin (4300), viewer (4400), and a single backend (18080)

### Mobile web (`pnpm run e2e:mobile:web`)

- Disposable setup patches application `1` to type `ED` with `title: null`, rewrites WMTS service `1` to the local stub, and creates a regular edition user
- Edition: `POST /api/authenticate/mobile` returns JSON `access_token` (no cookie); viewer/admin cookie logins remain empty-body; expired-only grants return `403` ([sitmun-backend-core#184](https://github.com/sitmun/sitmun-backend-core/issues/184))
- Edition: Bearer `access_token` exchanges for distinct `proxy_token`; client apps list only `ED`, each app has a non-blank `name`, and never includes `config.mbtilesUrl`
- Edition: mobile token cannot call account/admin APIs
- Touristic: anonymous client application list includes type `T`; private profile denied
- Proxy/MBTiles: missing bearer and `access_token`-as-proxy denied; authorized `proxy_token` estimate/create through `/middleware/proxy/{app}/{ter}/mbtiles...`; opaque `jobHandle`; direct gateway `/mbtiles` is `404`
- Starts backend (18080), proxy (18082), MBTiles (18084), WMTS stub (18094), and gateway (18081)
- API-only through the gateway. Does not start Ionic web shells.

### Mobile Android (`pnpm run e2e:mobile:android`)

- Builds debug APKs from temporary copies of pinned `sitmun-mobile/*` sources (does not commit Android projects); runs `cap add android` when the native project is absent
- Requires `adb`, `ANDROID_HOME`/`ANDROID_SDK_ROOT`, Maestro CLI, and a connected API 34 emulator/device
- Uses `adb reverse tcp:18081` and Maestro flows under `e2e/mobile/android/`
- Records source SHA and APK SHA-256 under `test-results/mobile-android/`
- Split coverage:
  - **Maestro UI**: edition invalid and valid login (HTML ids via `androidWebViewHierarchy: devtools`; `hideKeyboard` before submit), touristic public profile (same DevTools hierarchy; auto-enter after tree provisioning via `POST /api/application-trees`)
  - **Gateway/API contracts** (before APK builds): missing bearer, wrong territory, `access_token` rejected as proxy, estimate/create/status/file with opaque `jobHandle`, direct `/mbtiles` is `404`
- Does not run `adb shell am kill-all` (it ANRs `system`/`systemui` and hides the WebView)
- Writes Maestro debug output under `test-results/mobile-android/maestro/<flow>/` (`--debug-output` + `--test-output-dir`; CI uploads that tree on failure)

## Prerequisites

Node is the root `.nvmrc`. pnpm is `packageManager` in the root `package.json`. Run `pnpm ci` from the repo root.

- Java 17
- Admin dependencies, from the repo root: `pnpm ci --filter ./sitmun-admin...`
- Viewer dependencies, from the repo root: `pnpm ci --filter ./sitmun-viewer...`
- Chromium: `pnpm run e2e:install` (re-run after `@playwright/test` upgrades)

### Playwright browser missing

If launch fails with `browserType.launch: Executable doesn't exist` (a Cursor sandbox cache path contains `cursor-sandbox-cache/.../playwright/`):

```bash
pnpm run e2e:install
```

Rerun the suite outside the sandbox. A missing browser executable is environment setup.

## Owned ports

| Process | Port |
| ------- | ---- |
| Admin (`ng serve` E2E) | 4300 |
| Viewer (`ng serve` E2E) | 4400 |
| Backend (`bootRun` H2) | 18080 |
| Mobile gateway (`/backend`, `/middleware`) | 18081 |
| Proxy middleware | 18082 |
| Secured WMS stub | 18093 |
| WMTS stub (mobile) | 18094 |
| MBTiles (internal; not on gateway) | 18084 |

The suite starts its own processes and fails if a listed port is already occupied. Viewer, mia-cross, and both mobile suites also bind proxy port 18082. Admin, viewer, and mia-cross also bind the WMS stub port 18093.

## Commands

```bash
# from the repo root
pnpm ci
pnpm run e2e:install

# admin
pnpm run e2e
pnpm run e2e:ui
pnpm run e2e --project=admin-forms

# viewer (+ proxy + secured stub)
pnpm run e2e:viewer
pnpm run e2e:viewer:ui
pnpm run e2e:viewer --project=viewer-public
pnpm run e2e:viewer --project=viewer-password
pnpm run e2e:viewer --project=viewer-catalog
pnpm run e2e:viewer --project=viewer-legend
pnpm run e2e:viewer --project=viewer-basemap
pnpm run e2e:viewer --project=viewer-overview
pnpm run e2e:viewer --project=viewer-broken-background
pnpm run e2e:viewer --project=viewer-scale
pnpm run e2e:viewer --project=viewer-share-3d
pnpm run e2e:viewer --project=viewer-mia

# MIA / Plantilla / literal cross-stack (admin + viewer + proxy + stub)
pnpm run e2e:mia-cross
pnpm run e2e:mia-cross:ui

# admin → viewer responsible institution (shared backend)
pnpm run e2e:application-contact

# mobile edition auth + MBTiles via middleware
pnpm run e2e:mobile:web
# Android emulator + Maestro
# pnpm run e2e:mobile:android
```

## Credential boundaries (mobile edition)

| Credential | Used for |
| ---------- | -------- |
| `access_token` (JSON Bearer) | Backend `/api/authenticate/mobile` session; ED client reads; `POST /api/authenticate/proxy` |
| `proxy_token` (JSON Bearer) | Middleware `/middleware/**` only (map proxy + MBTiles) |
| `X-SITMUN-Proxy-Key` | Proxy → backend `/api/config/proxy` and `/api/config/proxy/mbtiles` |
| Opaque `jobHandle` | MBTiles status/file; bound to principal/app/territory |

Browser `/api/authenticate` and `/api/authenticate/admin` remain cookie-only empty-body logins. Pre-change edition APKs that called `/api/authenticate` for JWT JSON are unsupported.

## TDD workflow

For covered behavior spanning a browser and multiple components:

1. Add or extend the smallest spec that reproduces the expected behavior.
2. Run its file or Playwright project and confirm the expected failure.
3. Implement the minimum change and rerun the targeted test.
4. Run focused tests in each changed module.
5. Run the full affected root suite before handoff.

Use module unit or slice tests for isolated logic and both layers when a
cross-stack regression also has meaningful local contracts. Extend this
harness or document the gap when the behavior is outside current coverage.

## State model

- Fresh in-memory H2 database per suite run (Playwright `reuseExistingServer` is always `false`), unless `SITMUN_E2E_DATASOURCE_URL` names an existing database. That path does not drop it. Both paths load the test changelog: the shipped master, then fixture rows in the 10000 band. On an upgraded database the shipped changesets are already recorded, so only the fixture changeset runs.
- Liquibase seeds `admin` / `admin`
- Admin form tests create unique entities and delete them via authenticated API cleanup
- Viewer setup provisions a dedicated regular user (password suite) plus disposable PoC users for applications 10002/10003; rewrites seeded WMS service 10003 to the local stub through the admin API; adds task-availability for `sitna.layerCatalog` / `workLayerManager` and patches tree-node `loadData`/`active` fixtures for catalog E2E; H2 is discarded when backend exits
- Application-contact suite uses one shared backend for admin write and viewer read of the same application row
- Auth/fixture files live under `e2e/.auth/` (gitignored)
- Seed IDs for viewer / mia-cross / mobile setup are declared in [e2e/viewer/fixtures.ts](viewer/fixtures.ts) and [e2e/mobile/fixtures.ts](mobile/fixtures.ts) (examples: app `1`, WMS service `3`, MIA parent task `42`, Menorca app `12` / territory `4` / GEO `1304` / tree node `12094`). Liquibase drift of those IDs fails E2E opaquely.

## Credential boundaries (viewer)

| Credential | Used for |
| ---------- | -------- |
| `viewer_access_token` cookie | Backend APIs after password login |
| `proxy_token` (IndexedDB) | Bearer on `/middleware/**` only |
| `X-SITMUN-Proxy-Key` | Proxy → backend `/api/config/proxy` |
| Upstream Basic auth | Proxy → local WMS stub |

## Failure artifacts

- HTML report: `playwright-report/`
- Traces / screenshots / videos: `test-results/`
- Android Maestro debug (CI upload on failure): `test-results/mobile-android/maestro/`
- Treat reports as restricted CI artifacts; do not paste Authorization values from traces into tickets

```bash
pnpm exec playwright show-report
```

## Limitations

- Default database is in-memory H2. `SITMUN_E2E_DATASOURCE_URL` points this admin backend at an existing database, runs the test changelog with `drop-first` false, and is the upgraded PostgreSQL 16 run. The PostgreSQL 16 upgrade job sets that URL and runs `pnpm run e2e`. Viewer, mia-cross, application-contact, and mobile stay on H2; do not set the variable for those suites.
- No OIDC login
- Admin suite does not cover Application / Layer `app-relation-grid` **CRUD** except MIA Parameters add+reload in `mia-form.spec.ts` and Plantilla Roles/Territories add+reload in `template-task-relations.spec.ts`. Layers form now asserts lazy association GETs for Territories / Permissions / Trees (not grid CRUD). Role/User/Territory/MIA Details create/edit and application-contact (Application Details field) are separate and do not exercise relation-grid CRUD
- Viewer suite covers configuration + proxy GetCapabilities, plus layer-catalog radio/`loadData` DOM contracts; not full SITNA tile painting
- Mobile web suite is API-level (gateway + backend + proxy + MBTiles); it does not drive the Ionic UI in Chromium
- Edition mobile WFS origin (`/proxy/...` vs Capacitor `https://localhost`) is covered by edition Jest, not `e2e:mobile:web`
- Touristic GPS permission sheet and tablet APK layout are not in Maestro or Playwright
- Mobile Android suite does not harden release manifests (app Android source is unchanged)
- MBTiles protected-source credentials, job-handle key rotation multi-key support, rate/size/time limits, and iOS are absent from this harness
- SITNA identify, simulate, and catalog layout measurements use `page.evaluate` on TC or DOM boxes as harness hooks.
