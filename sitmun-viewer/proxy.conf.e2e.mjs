import { urls } from '../e2e/ports.mjs';

const forwarded = (prefix) => ({
  'X-Forwarded-Host': new URL(urls.viewer).host,
  'X-Forwarded-Proto': 'http',
  'X-Forwarded-Prefix': prefix,
});

export default {
  '/backend': {
    target: urls.backend,
    secure: false,
    changeOrigin: true,
    pathRewrite: { '^/backend': '' },
    headers: forwarded('/backend'),
  },
  '/middleware': {
    target: urls.proxy,
    secure: false,
    changeOrigin: true,
    pathRewrite: { '^/middleware': '' },
    headers: forwarded('/middleware'),
  },
};
