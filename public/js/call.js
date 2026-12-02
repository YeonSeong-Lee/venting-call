// 한 통의 전화. 발신 → 연결음 → 상대가 받아 인사 한 마디 → 사용자가 털어놓는 동안 조용히 듣기 → 사용자가 끊음.
// 상대는 인사 뒤로 대답하지 않고 먼저 끊지도 않는다. 이 모듈은 말을 보관하지 않고 자막 이벤트만 보낸다.
// 구매 후 선택한 통화의 기기 내 저장은 shop.js가 처리한다.
// 통화마다 AbortController 하나를 두고, 모든 타이머·음성 대기가 그 신호를 따른다.
// 그래서 어느 순간에 끊어도 끊은 뒤에는 아무것도 말하거나 화면을 바꾸지 않는다.
import { personaFor } from './personas.js';

export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class CallSession extends EventTarget {
  #listenAc = null;
  #turnAc = null;
  #greetingFinished = false;
  #hasInput = false;

  constructor({ number, tones, speaker, listener }) {
    super();
    this.number = number;
    this.persona = personaFor(number);
    this.tones = tones;
    this.speaker = speaker;
    this.listener = listener;
    this.ac = new AbortController();
    this.state = 'idle';
    this.activity = null;
    this.voiceCaptions = false;
    this.connectedAt = 0;
    this.endReason = null;
  }

  get signal() {
    return this.ac.signal;
  }

  #emit(type, detail = {}) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  #setState(state) {
    this.state = state;
    this.#emit('state', { state });
  }

  #setActivity(activity) {
    if (this.activity === activity) return;
    this.activity = activity;
    this.#emit('activity', { activity });
  }

  async start() {
    const signal = this.signal;
    try {
      this.#setState('dialing');
      this.tones.playDialTone();
      this.tones.prepareGreeting();
      await sleep(550, signal);

      this.#setState('ringing');
      const ringingMs = this.tones.startRingback();
      await sleep(ringingMs + 220, signal);

      this.tones.stopCallTone();
      this.tones.pickup();
      this.tones.startLineNoise();
      this.connectedAt = performance.now();
      this.#setState('connected');
      await sleep(140, signal);

      if (!this.#hasInput) await this.#sayGreeting(this.persona.greeting, signal);
      if (signal.aborted) return;
      this.#greetingFinished = true;
      this.#emit('caption', { who: 'ai', text: '', reset: true });
      if (this.voiceCaptions) this.#listen();
      else this.#setActivity('waiting');
    } catch (err) {
      if (signal.aborted) return;
      console.error('통화 중 오류', err);
      this.hangup('error');
    }
  }

  /** 받자마자 하는 인사. 상대가 하는 말은 이것뿐이다. 가운데 프로필을 누르면 건너뛴다. */
  async #sayGreeting(greeting, signal) {
    const turn = new AbortController();
    const relay = () => turn.abort();
    signal.addEventListener('abort', relay, { once: true });
    this.#turnAc = turn;
    try {
      this.#setActivity('speaking');
      this.#emit('caption', { who: 'ai', text: greeting });
      const played = await this.tones.playGreeting(turn.signal);
      if (!played && !turn.signal.aborted) {
        await this.speaker.speak(greeting, { ...this.persona.voice, signal: turn.signal });
      }
    } finally {
      signal.removeEventListener('abort', relay);
      if (this.#turnAc === turn) this.#turnAc = null;
    }
  }

  /** 내 말 자막을 선택한 동안에만 음성을 인식한다. */
  async #listen() {
    const controller = new AbortController();
    const { signal } = controller;
    this.#listenAc = controller;
    this.#setActivity('listening');
    while (!signal.aborted) {
      const input = await this.listener.listen({
        signal,
        onInterim: (text) => {
          if (!signal.aborted && text) this.#showUserCaption(text, true);
        },
      }).catch(() => ({ kind: 'error' }));
      if (signal.aborted) return;
      if (input.kind === 'speech') {
        this.#showUserCaption(input.text);
      } else if (input.kind !== 'silence') {
        this.listener.recheck();
        this.setVoiceCaptions(false);
        this.#emit('voice-unavailable');
      }
    }
  }

  #showUserCaption(text, interim = false) {
    if (!this.#hasInput) {
      this.#hasInput = true;
      this.#emit('caption', { who: 'ai', text: '', reset: true });
    }
    this.#emit('caption', { who: 'me', text, interim });
  }

  // ── 화면에서 부르는 동작 ──────────────────────────────────────

  /** 사용자가 끊을 때. 상대는 먼저 끊지 않는다. 여러 번 불러도 한 번만 처리한다. */
  hangup(reason = 'local') {
    if (this.state === 'ended') return;
    this.endReason = reason;
    this.duration = this.connectedAt ? performance.now() - this.connectedAt : 0;
    this.ac.abort();
    this.#listenAc?.abort();
    this.#listenAc = null;
    this.voiceCaptions = false;
    this.speaker.cancel();
    this.tones.stopCallTone();
    this.tones.stopLineNoise();
    this.tones.endTone();
    this.activity = null;
    this.#emit('activity', { activity: null });
    this.#setState('ended');
  }

  /** 상대가 인사하는 중에 끊고 끼어든다. */
  interrupt() {
    this.#turnAc?.abort();
    this.speaker.cancel();
  }

  sendText(text) {
    const t = String(text).trim().slice(0, 500);
    if (!t || this.state !== 'connected') return;
    // 인사 도중에 털어놓기 시작하면 인사를 멈춘다.
    if (this.activity === 'speaking') this.interrupt();
    this.#showUserCaption(t);
  }

  setVoiceCaptions(enabled) {
    if (this.state !== 'connected' || enabled === this.voiceCaptions) return;
    if (enabled && !this.listener.available) return;
    this.voiceCaptions = enabled;
    this.#emit('voice-captions', { enabled });
    if (!this.#greetingFinished) return;
    if (enabled) {
      this.#listen();
    } else {
      this.#listenAc?.abort();
      this.#listenAc = null;
      this.#setActivity('waiting');
    }
  }
}
