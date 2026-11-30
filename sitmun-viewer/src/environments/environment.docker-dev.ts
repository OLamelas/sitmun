// Development build served by the Compose nginx (docker/front/Dockerfile, ENVIRONMENT=development).

import packageJson from '../../package.json';

export const environment = {
  production: false,
  hashLocationStrategy: false,
  hideBackgroundImage: false,
  hideDNIEAccess: true,
  // nginx serves the backend beside the app, so the URL follows <base href>
  // and works on any host port and PUBLIC_BASE_PATH.
  apiUrl: new URL('../backend', document.baseURI).pathname,
  version: packageJson.version,
  environmentName: 'Development',
  buildTimestamp: new Date().toISOString(),
  loginBackgroundImageUrl: '',
  proxyTokenRefreshIntervalMs: 2 * 60 * 1000,
  sessionTokenRefreshIntervalMs: 2 * 60 * 1000
};
