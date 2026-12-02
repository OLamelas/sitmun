/**
 * Every port the root E2E harness binds, shifted by SITMUN_E2E_PORT_OFFSET.
 * Imported by the Playwright configs and specs, the e2e/scripts processes, and
 * the admin/viewer E2E proxy configs, so two checkouts can run suites at once.
 */
const BASE = {
  backend: 29200,
  gateway: 29201,
  proxy: 29202,
  mbtiles: 29203,
  wmsStub: 29204,
  wmtsStub: 29205,
  admin: 29206,
  viewer: 29207,
};

// 29200-29299 has no IANA TCP assignment (registry read 2026-11-28) and sits below
// the Linux ephemeral range (32768). A block of 8 and a step of 10 give each of up
// to 10 checkouts its own ports inside that range.
const STEP = 10;
const MAX_OFFSET = 90;

function readOffset(raw) {
  if (raw === undefined || raw === '') {
    return 0;
  }
  const offset = Number(raw);
  if (!Number.isInteger(offset) || offset < 0 || offset > MAX_OFFSET || offset % STEP !== 0) {
    throw new Error(
      `SITMUN_E2E_PORT_OFFSET must be a multiple of ${STEP} from 0 to ${MAX_OFFSET}, got "${raw}"`,
    );
  }
  return offset;
}

export const portOffset = readOffset(process.env.SITMUN_E2E_PORT_OFFSET);

export const ports = Object.freeze(
  Object.fromEntries(Object.entries(BASE).map(([name, port]) => [name, port + portOffset])),
);

// Stubs and the gateway bind 127.0.0.1 only, admin `ng serve` binds ::1, the rest bind every interface.
export const urls = Object.freeze({
  admin: `http://localhost:${ports.admin}`,
  viewer: `http://localhost:${ports.viewer}`,
  backend: `http://localhost:${ports.backend}`,
  proxy: `http://localhost:${ports.proxy}`,
  gateway: `http://127.0.0.1:${ports.gateway}`,
  mbtiles: `http://127.0.0.1:${ports.mbtiles}`,
  wmsStub: `http://127.0.0.1:${ports.wmsStub}`,
  wmtsStub: `http://127.0.0.1:${ports.wmtsStub}`,
  // The mobile gateway forwards here: one address, and the Host the backend builds links from.
  backendIpv4: `http://127.0.0.1:${ports.backend}`,
  proxyIpv4: `http://127.0.0.1:${ports.proxy}`,
});
