import { createHmac } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { BACKEND, MIDDLEWARE } from './fixtures';
import { loadMobileFixture, mobileAccessToken } from './helpers';

// SITMUN_USER_SECRET in e2e/scripts/e2e-backend-mobile.mjs; it signs every token.
const USER_SECRET = 'test-only-insecure-user-secret-32-bytes';

/** The same proxy token re-signed with the backend key and `exp` moved by `offsetSeconds` from now. */
function withExpiry(proxyToken: string, offsetSeconds: number): string {
  const [header, payload] = proxyToken.split('.');
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  const now = Math.floor(Date.now() / 1000);
  const body = Buffer.from(
    JSON.stringify({ ...claims, iat: now - 7200, exp: now + offsetSeconds }),
  ).toString('base64url');
  const { alg } = JSON.parse(Buffer.from(header, 'base64url').toString('utf8'));
  const signature = createHmac(`sha${String(alg).slice(2)}`, USER_SECRET)
    .update(`${header}.${body}`)
    .digest('base64url');
  return `${header}.${body}.${signature}`;
}

test.describe('edition upload after the proxy token expires (#196)', () => {
  test('an expired proxy token gets 401 and a token reissued from the same access token is accepted', async ({
    request,
  }) => {
    const fixture = await loadMobileFixture();
    const access = await mobileAccessToken(request);
    const exchange = async () => {
      const response = await request.post(`${BACKEND}/api/authenticate/proxy`, {
        headers: { Authorization: `Bearer ${access}` },
      });
      expect(response.status(), await response.text()).toBe(200);
      return (await response.json()).proxy_token as string;
    };
    const capabilities = (proxyToken: string) =>
      request.get(
        `${MIDDLEWARE}/proxy/${fixture.appId}/${fixture.territoryId}/WMTS/${fixture.serviceId}`,
        {
          headers: { Authorization: `Bearer ${proxyToken}` },
          params: { SERVICE: 'WMTS', REQUEST: 'GetCapabilities' },
        },
      );

    const first = await exchange();
    const allowed = await capabilities(first);
    expect(allowed.status(), await allowed.text()).toBe(200);

    // Control: the re-signed token is valid while its exp is in the future.
    const resigned = await capabilities(withExpiry(first, 600));
    expect(resigned.status(), await resigned.text()).toBe(200);

    const stale = await capabilities(withExpiry(first, -3600));
    expect(stale.status(), await stale.text()).toBe(401);

    const renewed = await capabilities(await exchange());
    expect(renewed.status(), await renewed.text()).toBe(200);
  });
});
