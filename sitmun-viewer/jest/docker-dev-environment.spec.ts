import { readFileSync } from 'node:fs';
import * as path from 'node:path';

const ROOT = path.join(__dirname, '..');
const DEVELOPMENT = 'src/environments/environment.ts';

type FileReplacement = { replace: string; with: string };

function dockerDevEnvironmentFile(): string {
  const angular = JSON.parse(
    readFileSync(path.join(ROOT, 'angular.json'), 'utf8')
  );
  const replacements: FileReplacement[] =
    angular.projects['viewer-app'].architect.build.configurations['docker-dev']
      .fileReplacements ?? [];
  return (
    replacements.find((r) => r.replace === DEVELOPMENT)?.with ?? DEVELOPMENT
  );
}

// Where a stack published on another host port (LOCAL_PORT) serves this app:
// a host, port and base path that all differ from the `ng serve` default.
const SERVED_FROM = 'http://sitmun.test:9100/sitmun/';

describe('docker-dev build environment', () => {
  it('calls the backend on the origin and base path that serve the app', async () => {
    const { environment: development } = await import(
      path.join(ROOT, DEVELOPMENT)
    );
    const defaultBackend = new URL(development.apiUrl);
    expect(new URL(SERVED_FROM).host).not.toBe(defaultBackend.host);

    const base = document.createElement('base');
    base.href = `${SERVED_FROM}viewer/`;
    document.head.append(base);

    const { environment } = await import(
      path.join(ROOT, dockerDevEnvironmentFile())
    );
    const backend = new URL(environment.apiUrl, document.baseURI).href;

    expect(backend).toBe(`${SERVED_FROM}backend`);
    expect(backend).not.toBe(defaultBackend.href);
    base.remove();
  });
});
