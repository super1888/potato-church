import createNextIntlPlugin from 'next-intl/plugin';

export default createNextIntlPlugin('./src/i18n/request.ts')({
  // Return the status and metadata together, including for clients which do not run JavaScript.
  htmlLimitedBots: /.*/,
  generateEtags: false,
  images: {localPatterns: [{pathname:'/art/**'}, {pathname:'/museum-mark.svg'}]},
  // The export renderer lives in an async server chunk. Include its file-backed
  // assets when this route is packaged on its own.
  outputFileTracingIncludes: {
    '/api/v1/exports': ['./src/server/fonts/*', './public/art/potato-armillary.svg'],
    '/api/v1/media': ['./src/server/photo-worker.cjs'],
  },
  poweredByHeader: false,
  devIndicators: false,
  async redirects() {
    return [{source: '/', destination: '/zh', permanent: false}];
  },
  async headers() {
    return [{source: '/:path*', headers: [
      {key: 'Referrer-Policy', value: 'same-origin'},
      {key: 'X-Content-Type-Options', value: 'nosniff'}
    ]}];
  }
});
