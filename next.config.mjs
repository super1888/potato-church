import createNextIntlPlugin from 'next-intl/plugin';

export default createNextIntlPlugin('./src/i18n/request.ts')({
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
