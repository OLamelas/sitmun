// Development build served by the Compose nginx (docker/front/Dockerfile, ENVIRONMENT=development).

import { LogLevel } from '@app/services/log-level.enum';

import packageJson from '../../package.json';

export const environment = {
  production: false,
  // nginx serves the backend beside the app, so the URL follows <base href>
  // and works on any host port and PUBLIC_BASE_PATH.
  apiBaseURL: new URL('../backend', document.baseURI).pathname,
  logLevel: LogLevel.Debug,
  version: packageJson.version,
  buildTimestamp: new Date().toISOString(),
  environmentName: 'development',
  sessionTokenRefreshIntervalMs: 2 * 60 * 1000,
  // Interface languages on the waiting page. The rest of the app uses the database list.
  waitingPageLanguages: ['es', 'en', 'fr', 'ca', 'oc-aranes', 'pt-PT']
};
