// Đóng gói thư viện vào www/vendor.js để app không tải mã từ CDN lúc chạy
// (mở được khi CDN bị chặn, và App Store/Google Play không cho tải mã thực thi từ xa),
// đồng thời ghi số phiên bản của package.json vào www/version.js.
import { build } from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const { version } = JSON.parse(readFileSync(`${root}/package.json`, 'utf8'));

await build({
  entryPoints: [`${root}/web/vendor.js`],
  outfile: `${root}/www/vendor.js`,
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['chrome107', 'safari15.4'],
  legalComments: 'none',
});
writeFileSync(`${root}/www/version.js`, `self.AUTUMN_VERSION = '${version}';\n`);
console.log(`www/vendor.js, www/version.js (v${version})`);
