import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const { AMAP_SECURITY_JS_CODE: code } = loadEnv(mode, process.cwd(), 'AMAP_');
  const proxy = code ? {
    '/_AMapService/': {
      target: 'https://restapi.amap.com',
      changeOrigin: true,
      rewrite(path) {
        const url = new URL(path, 'http://localhost');
        url.searchParams.set('jscode', code);
        return url.pathname.slice('/_AMapService'.length) + url.search;
      },
    },
  } : undefined;
  return { base: '/Travel-Map/', server: { proxy }, preview: { proxy } };
});
