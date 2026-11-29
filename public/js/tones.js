// 전화기 소리를 Web Audio로 직접 합성한다. 녹음 파일 없이 실제 규격 주파수를 쓴다.
//  - 키패드: DTMF 듀얼톤(행 697/770/852/941Hz × 열 1209/1336/1477Hz). 누르고 있는 동안 계속 울린다.
//  - 발신 시작음: 한국 전화의 발신음 주파수(350Hz + 440Hz)를 짧게 재생한다.
//  - 연결음: 440Hz + 480Hz, 1초 울림 / 2초 쉼. 두 주파수의 40Hz 맥놀이가 "뚜르르르" 소리를 만든다.
//  - 통화 중/끊김: 480Hz + 620Hz 짧은 단속음 "뚜-뚜-뚜".

import { GREETING_MP3 } from './greeting-audio.js';

const ROW = { 1: 697, 2: 697, 3: 697, 4: 770, 5: 770, 6: 770, 7: 852, 8: 852, 9: 852, '*': 941, 0: 941, '#': 941 };
const COL = { 1: 1209, 2: 1336, 3: 1477, 4: 1209, 5: 1336, 6: 1477, 7: 1209, 8: 1336, 9: 1477, '*': 1209, 0: 1336, '#': 1477 };

export const DTMF_FREQUENCIES = { ROW, COL };

export class ToneEngine {
  #ctx = null;
  #out = null;
  #callTone = null;
  #noise = null;
  #given = null;
  #greetingBuffer = null;

  /** context: 테스트에서 OfflineAudioContext로 실제 파형을 렌더링해 검사할 때만 넘긴다. */
  constructor({ context } = {}) {
    this.#given = context ?? null;
  }

  /** 사용자 입력 이벤트 안에서 부르면 오디오가 풀린다(iOS 포함). */
  ensure() {
    if (!this.#ctx) {
      const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!AC && !this.#given) return null;
      const ctx = this.#given ?? new AC({ latencyHint: 'interactive' });
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.ratio.value = 4;
      const out = ctx.createGain();
      out.gain.value = 0.9;
      out.connect(comp).connect(ctx.destination);
      this.#ctx = ctx;
      this.#out = out;
    }
    if (!this.#given && this.#ctx.state !== 'running') this.#ctx.resume().catch(() => {});
    return this.#ctx;
  }

  #dualTone(f1, f2, level, dest) {
    const ctx = this.#ctx;
    return [f1, f2].map((f, i) => {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      const g = ctx.createGain();
      // 실제 DTMF처럼 높은 주파수 쪽을 살짝 크게(twist) 낸다.
      g.gain.value = i === 1 ? level * 1.25 : level;
      o.connect(g).connect(dest);
      return o;
    });
  }

  /** 키를 누르는 순간 호출. 반환값을 stopDtmf에 넘기면 멈춘다. */
  startDtmf(key) {
    const ctx = this.ensure();
    if (!ctx || !(key in ROW)) return null;
    const t = ctx.currentTime;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(1, t + 0.005);
    env.connect(this.#out);
    const oscs = this.#dualTone(ROW[key], COL[key], 0.12, env);
    for (const o of oscs) o.start(t);
    const voice = { env, oscs, t0: t, stopped: false, timer: 0 };
    // 손을 뗐다는 신호를 놓쳐도 영원히 울리지 않게 한다.
    voice.timer = setTimeout(() => this.stopDtmf(voice), 6000);
    return voice;
  }

  /** 아주 짧게 톡 쳐도 실제 폰처럼 최소 길이만큼은 울린다. */
  stopDtmf(voice, minDuration = 0.09) {
    if (!voice || voice.stopped || !this.#ctx) return;
    voice.stopped = true;
    clearTimeout(voice.timer);
    const t = Math.max(this.#ctx.currentTime, voice.t0 + minDuration);
    voice.env.gain.setValueAtTime(1, t);
    voice.env.gain.linearRampToValueAtTime(0, t + 0.012);
    for (const o of voice.oscs) o.stop(t + 0.03);
    voice.oscs[0].onended = () => voice.env.disconnect();
  }

  playDtmf(key, duration = 0.12) {
    this.stopDtmf(this.startDtmf(key), duration);
  }

  /** 통화 버튼을 눌렀을 때 연결음 앞에 나는 짧은 발신음. */
  playDialTone() {
    const ctx = this.ensure();
    if (!ctx) return;
    this.stopCallTone();
    this.#callTone = this.#blip([350, 440], ctx.currentTime, 0.26, 0.075);
  }

  /** 연결음 두 번을 예약하고 마지막 울림까지 걸리는 시간(ms)을 돌려준다. */
  startRingback() {
    const ctx = this.ensure();
    const duration = 4050; // 시작 여유 50ms + 1초 울림 + 2초 쉼 + 1초 울림
    if (!ctx) return duration;
    this.stopCallTone();
    const t = ctx.currentTime + 0.05;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, ctx.currentTime);
    env.connect(this.#out);
    const oscs = this.#dualTone(440, 480, 0.085, env);
    for (const offset of [0, 3]) {
      const s = t + offset;
      env.gain.setValueAtTime(0, s);
      env.gain.linearRampToValueAtTime(1, s + 0.02);
      env.gain.setValueAtTime(1, s + 0.98);
      env.gain.linearRampToValueAtTime(0, s + 1.0);
    }
    for (const o of oscs) o.start(t);
    this.#callTone = { env, oscs };
    return duration;
  }

  stopCallTone() {
    if (!this.#callTone) return;
    const { env, oscs } = this.#callTone;
    this.#callTone = null;
    const t = this.#ctx.currentTime;
    env.gain.cancelScheduledValues(t);
    env.gain.setValueAtTime(env.gain.value, t);
    env.gain.linearRampToValueAtTime(0, t + 0.03);
    for (const o of oscs) o.stop(t + 0.05);
    oscs[0].onended = () => env.disconnect();
  }

  #blip(freqs, start, dur, level) {
    const ctx = this.#ctx;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, start);
    env.gain.linearRampToValueAtTime(1, start + 0.008);
    env.gain.setValueAtTime(1, start + dur - 0.015);
    env.gain.linearRampToValueAtTime(0, start + dur);
    env.connect(this.#out);
    const oscs = freqs.length === 2 ? this.#dualTone(freqs[0], freqs[1], level, env) : freqs.map((f) => {
      const o = ctx.createOscillator();
      o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = level;
      o.connect(g).connect(env);
      return o;
    });
    for (const o of oscs) {
      o.start(start);
      o.stop(start + dur + 0.02);
    }
    oscs[0].onended = () => {
      if (this.#callTone?.env === env) this.#callTone = null;
      env.disconnect();
    };
    return { env, oscs };
  }

  /** 상대가 전화를 받는 순간의 "딸깍". */
  pickup() {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    const len = Math.floor(ctx.sampleRate * 0.03);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1800;
    bp.Q.value = 0.8;
    const g = ctx.createGain();
    g.gain.value = 0.35;
    src.connect(bp).connect(g).connect(this.#out);
    src.start(t);
    src.onended = () => g.disconnect();
  }

  /** 발신 중 인사 음성을 미리 디코딩한다. */
  prepareGreeting() {
    const ctx = this.#ctx;
    if (!ctx || this.#greetingBuffer) return;
    const bytes = Uint8Array.from(atob(GREETING_MP3), (char) => char.charCodeAt(0));
    this.#greetingBuffer = ctx.decodeAudioData(bytes.buffer).catch(() => {
      this.#greetingBuffer = null;
      return null;
    });
  }

  get canPlayGreeting() {
    return this.#ctx?.state === 'running' && this.#greetingBuffer !== null;
  }

  async playGreeting(signal) {
    const buffer = await this.#greetingBuffer;
    if (!buffer || signal.aborted || !this.canPlayGreeting) return false;

    const source = this.#ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.#out);
    return new Promise((resolve) => {
      const finish = () => {
        signal.removeEventListener('abort', abort);
        source.onended = null;
        source.disconnect();
        resolve(true);
      };
      const abort = () => {
        source.stop();
        finish();
      };
      source.onended = finish;
      signal.addEventListener('abort', abort, { once: true });
      source.start();
    });
  }

  /** 내가 끊을 때 나는 짧은 두 음. */
  endTone() {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime + 0.02;
    this.#blip([660], t, 0.09, 0.16);
    this.#blip([494], t + 0.13, 0.12, 0.16);
  }

  /** 상대가 끊었을 때 "뚜-뚜-뚜". 재생 시간(초)을 돌려준다. */
  playBusy(cycles = 3, on = 0.32, off = 0.32) {
    const ctx = this.ensure();
    if (!ctx) return 0;
    const t = ctx.currentTime + 0.05;
    for (let i = 0; i < cycles; i++) this.#blip([480, 620], t + i * (on + off), on, 0.09);
    return cycles * (on + off);
  }

  /** 통화 중 아주 작게 깔리는 회선 잡음. 실제 전화의 "연결된 느낌"을 준다. */
  startLineNoise() {
    const ctx = this.ensure();
    if (!ctx || this.#noise) return;
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02; // 브라운 노이즈
      d[i] = last * 3.5;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1100;
    bp.Q.value = 0.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, ctx.currentTime);
    g.gain.linearRampToValueAtTime(0.018, ctx.currentTime + 0.4);
    src.connect(bp).connect(g).connect(this.#out);
    src.start();
    this.#noise = { src, g };
  }

  stopLineNoise() {
    if (!this.#noise || !this.#ctx) return;
    const { src, g } = this.#noise;
    this.#noise = null;
    const t = this.#ctx.currentTime;
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(g.gain.value, t);
    g.gain.linearRampToValueAtTime(0, t + 0.08);
    src.stop(t + 0.1);
    src.onended = () => g.disconnect();
  }
}
