// 웹 버전 미리 보기: public/을 정적 파일로만 띄운다.  npm start  →  http://localhost:3000
// 앱은 서버 없이 브라우저 안에서만 동작한다. 배포할 때는 이 스크립트 없이 public/ 폴더를 정적 호스팅에 그대로 올린다.
//
//   PORT=3001        다른 포트로 띄우기
//   HOST=0.0.0.0     같은 네트워크의 휴대폰에서 열어 보기(마이크는 HTTPS나 localhost에서만 열린다)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

/** dir 안의 파일만 GET/HEAD로 돌려주는 정적 파일 서버. E2E 테스트도 이것으로 화면을 띄운다. */
export function createStaticServer(dir) {
  const root = path.resolve(dir);
  const end = (res, status, headers = {}) => {
    res.writeHead(status, headers);
    res.end();
  };
  return http.createServer(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return end(res, 405, { allow: 'GET, HEAD' });
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
    } catch {
      return end(res, 400);
    }
    if (pathname.includes('\0')) return end(res, 400);
    if (pathname.endsWith('/')) pathname += 'index.html';
    const file = path.resolve(root, `.${pathname}`);
    if (!file.startsWith(root + path.sep)) return end(res, 404);

    let data;
    try {
      data = await readFile(file);
    } catch {
      return end(res, 404);
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      'cache-control': 'no-cache',
      'x-content-type-options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}

// node scripts/serve.js로 직접 실행했을 때만 띄운다(테스트는 createStaticServer만 가져다 쓴다).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const PORT = Number(process.env.PORT) || 3000;
  const HOST = process.env.HOST || '127.0.0.1';
  const server = createStaticServer(path.join(here, '..', 'public'));

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`포트 ${PORT}가 이미 사용 중입니다. 다른 포트로 실행하세요: PORT=3001 npm start`);
      process.exit(1);
    }
    throw err;
  });
  server.listen(PORT, HOST, () => {
    const shownHost = HOST === '0.0.0.0' || HOST === '127.0.0.1' ? 'localhost' : HOST;
    console.log(`\n  ☎  venting  →  http://${shownHost}:${PORT}\n`);
    console.log('  · 아무 번호나 눌러 전화해 보세요. 상대는 인사 뒤로 대답하지 않고 듣기만 합니다.');
    console.log('  · 화면 파일(public/)만 보여 주는 미리 보기입니다. 앱은 서버 없이 동작합니다.\n');
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
    setTimeout(() => process.exit(0), 1000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
