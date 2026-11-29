// 앱인토스(토스 미니앱) 설정. `ait build`가 이 파일을 읽어 dist/를 <appName>.ait 번들로 묶는다.
// appName은 toss.config.json에서 관리한다. 콘솔에 등록한 이름과 같아야 하고, 등록 후에는 바꿀 수 없다.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { defineConfig } from '@apps-in-toss/web-framework/config';

const toss = JSON.parse(readFileSync(path.resolve(process.cwd(), 'toss.config.json'), 'utf8'));
const appName = String(process.env.AIT_APP_NAME || toss.appName || '').trim();
if (!/^[a-z0-9][a-z0-9-]*$/.test(appName)) {
  throw new Error('toss.config.json의 appName에 앱인토스 콘솔에 등록한 영문 이름을 넣어 주세요. 예: "venting-call"');
}

export default defineConfig({
  // 콘솔에 등록한 appName과 같아야 업로드할 수 있다. 등록 후에는 바꿀 수 없다.
  appName,
  // 말로 털어놓을 때만 쓴다(음성 인식). 거절해도 '글로 말하기'로 통화할 수 있다.
  permissions: [{ name: 'microphone', access: 'access' }],
  navigationBar: {
    withBackButton: true, // 통화 중에는 뒤로가기 = 전화 끊기, 키패드 화면에서는 미니앱 닫기
    withHomeButton: false,
  },
  webView: {
    bounces: false,
    pullToRefreshEnabled: false,
    overScrollMode: 'never',
  },
  webBundleDir: 'dist',
});
