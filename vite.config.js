// 토스 미니앱 번들(dist/)을 만든다:  npm run build:toss
// 웹 버전은 빌드 없이 public/을 그대로 정적 호스팅에 올리므로 이 설정을 쓰지 않는다.
//
// 웹 버전과 다른 점
// - public/js/platform.js 대신 toss/platform.js(앱인토스 SDK: 햅틱, 뒤로가기, 마이크 권한, 화면 켜둠)를 쓴다.
// - 라이트 모드 고정, 핀치 줌 막기, PWA 설치 정보 제거(앱인토스 출시 가이드).
// - 외부 주소(https) 링크를 빼고, 남아 있으면 빌드를 멈춘다. 통화 내용은 전송하지 않으며 결제는 토스 브릿지를 쓴다.
// - 웹 버전용 보안 정책(CSP) meta는 뺀다. 토스 WebView에서는 앱인토스 브릿지가 돌아야 하므로 이전 번들처럼 CSP 없이 둔다.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));

/** index.html을 토스 미니앱에 맞게 고친다. 바뀌지 않으면 빌드를 멈춘다. */
function tossHtml() {
  return {
    name: 'ai-dial-toss-html',
    // Vite가 링크된 파일을 번들에 넣기 전에 고쳐야 manifest·아이콘이 번들에 들어가지 않는다.
    transformIndexHtml: { order: 'pre', handler: transform },
  };
  function transform(html) {
    const out = html
      .replace(/\s*(?:<!--(?:(?!-->)[\s\S])*-->\s*)?<meta http-equiv="Content-Security-Policy"[^>]*>/, '')
      .replace('<html lang="ko">', '<html lang="ko" data-platform="toss">')
      .replace(
        /<meta name="viewport"[^>]*>/,
        '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">',
      )
      .replace(/<meta name="theme-color"[^>]*>/, '<meta name="theme-color" content="#ffffff">')
      .replace(/<meta name="color-scheme"[^>]*>/, '<meta name="color-scheme" content="light">')
      .replace(/\s*<meta name="(?:mobile-web-app-capable|apple-mobile-web-app-[a-z-]+)"[^>]*>/g, '')
      .replace(/\s*<link rel="(?:manifest|icon|apple-touch-icon)"[^>]*>/g, '')
      .replace(/\s*<link rel="(?:preconnect|stylesheet)" href="https:[^>]*>/g, '');
    for (const must of ['data-platform="toss"', 'user-scalable=no', '<meta name="color-scheme" content="light">']) {
      if (!out.includes(must)) throw new Error(`index.html을 토스용으로 바꾸지 못했어요: ${must}`);
    }
    if (out.includes('rel="manifest"')) throw new Error('index.html에서 manifest를 빼지 못했어요');
    if (out.includes('Content-Security-Policy')) throw new Error('index.html에서 웹 버전 CSP를 빼지 못했어요');
    if (/(?:href|src)="https?:/.test(out)) throw new Error('토스 번들에 외부 주소가 남아 있어요');
    return out;
  }
}

export default defineConfig(() => ({
  root: path.join(here, 'public'),
  base: './',
  publicDir: false,
  plugins: [tossHtml()],
  resolve: {
    alias: [{ find: /^\.\/platform\.js$/, replacement: path.join(here, 'toss/platform.js') }],
  },
  build: {
    outDir: process.env.AI_DIAL_OUT_DIR ? path.resolve(process.env.AI_DIAL_OUT_DIR) : path.join(here, 'dist'),
    emptyOutDir: true,
    target: ['es2022', 'chrome100', 'safari15'],
  },
}));
