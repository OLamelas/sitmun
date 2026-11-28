import { urls } from '../e2e/ports.mjs';

export default {
  '/backend': {
    target: urls.backend,
    secure: false,
    changeOrigin: true,
    pathRewrite: { '^/backend': '' },
    headers: {
      'X-Forwarded-Host': new URL(urls.admin).host,
      'X-Forwarded-Proto': 'http',
      'X-Forwarded-Prefix': '/backend',
    },
  },
};
