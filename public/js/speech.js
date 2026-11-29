// 브라우저 내장 음성 합성(TTS)과 음성 인식(STT)을 통화에 맞게 감싼다.
// 어느 쪽이든 없거나 멈춰도 통화가 멈추지 않도록, 모든 대기에는 끝나는 시간이 있다.

const VOICE_PREFS = [/yuna|유나/i, /google 한국/i, /sora|소라/i, /heami|해미/i, /sunhi|선희/i, /injoon|인준/i, /narae|나래/i, /minsang|민상/i];

export class Speaker {
  #voice = null;
  #live = new Set(); // 크롬은 참조가 끊긴 발화의 end 이벤트를 놓치기도 해서 잡아둔다.

  constructor(lang = 'ko-KR') {
    this.lang = lang;
    this.synth = globalThis.speechSynthesis ?? null;
    if (this.synth) {
      this.#pickVoice();
      this.synth.addEventListener?.('voiceschanged', () => this.#pickVoice());
    }
  }

  /** 한국어 목소리가 있어야 실제로 소리를 낸다. 없으면 자막만 보여준다. */
  get canSpeak() {
    return !!this.synth && typeof SpeechSynthesisUtterance !== 'undefined' && !!this.#voice;
  }

  get voiceName() {
    return this.#voice?.name ?? null;
  }

  #pickVoice() {
    const ko = this.synth.getVoices().filter((v) => v.lang?.replace('_', '-').toLowerCase().startsWith('ko'));
    const score = (v) => {
      let s = 0;
      const i = VOICE_PREFS.findIndex((r) => r.test(v.name));
      if (i >= 0) s += 100 - i * 5;
      if (/premium|enhanced|향상|고급/i.test(v.name)) s += 50;
      if (v.localService) s += 5;
      return s;
    };
    this.#voice = ko.sort((a, b) => score(b) - score(a))[0] ?? null;
  }

  /** iOS는 첫 발화가 사용자 탭 안에서 나와야 이후 발화가 가능하다. 통화 버튼에서 부른다. */
  unlock() {
    if (!this.synth || typeof SpeechSynthesisUtterance === 'undefined') return;
    try {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      this.synth.speak(u);
    } catch {
      // 무시
    }
  }

  cancel() {
    try {
      this.synth?.cancel();
    } catch {
      // 무시
    }
  }

  /**
   * 한 문장을 말하고, 끝나면(또는 취소·오류·감시 타이머) resolve 된다.
   * 목소리가 없으면 읽는 데 걸릴 만큼만 기다린다.
   */
  speak(text, { rate = 1, pitch = 1, signal } = {}) {
    return new Promise((resolve) => {
      if (signal?.aborted || !text) return resolve('aborted');
      let done = false;
      let watchdog = 0;
      let utterance = null;
      const finish = (why) => {
        if (done) return;
        done = true;
        clearTimeout(watchdog);
        signal?.removeEventListener('abort', onAbort);
        if (utterance) this.#live.delete(utterance);
        resolve(why);
      };
      const onAbort = () => {
        if (utterance) this.cancel();
        finish('aborted');
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      if (!this.canSpeak) {
        watchdog = setTimeout(() => finish('silent'), 700 + text.length * 75);
        return;
      }

      utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = this.lang;
      utterance.voice = this.#voice;
      utterance.rate = rate;
      utterance.pitch = pitch;
      utterance.onend = () => finish('end');
      utterance.onerror = () => finish('error');
      this.#live.add(utterance);
      // 한국어는 초당 7~8음절 안팎. 넉넉히 잡고, 넘기면 멈춘 것으로 보고 다음으로 넘어간다.
      watchdog = setTimeout(() => {
        this.cancel();
        finish('timeout');
      }, 2500 + (text.length * 190) / rate);
      try {
        this.synth.resume(); // 크롬에서 가끔 일시정지 상태로 굳는 문제 방지
        this.synth.speak(utterance);
      } catch {
        finish('error');
      }
    });
  }
}

const BLOCKING_ERRORS = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'network', 'language-not-supported']);

export class Listener {
  #ready = false;
  #retry = false;
  #pending = null;

  /**
   * @param {string} lang
   * @param {{ prepare?: (o: {retry: boolean}) => Promise<'allowed'|'denied'> }} options
   *   prepare: 처음 듣기 전에 앱 쪽 마이크 권한을 확인한다(토스 미니앱). 없으면 브라우저가 직접 묻는다.
   */
  constructor(lang = 'ko-KR', { prepare = null } = {}) {
    this.lang = lang;
    this.prepare = prepare;
    this.Ctor = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition || null;
  }

  get available() {
    return !!this.Ctor;
  }

  /** 마이크를 거절당한 뒤 다시 시도할 때, 다음 듣기 전에 권한을 다시 확인한다. */
  recheck() {
    this.#ready = false;
    this.#retry = true;
  }

  /** 권한 확인은 한 번만 진행한다. 통화가 끊겨도 떠 있는 권한 창의 답은 다음 듣기에 쓴다. */
  #permission(signal) {
    if (!this.#pending) {
      const retry = this.#retry;
      this.#retry = false;
      this.#pending = Promise.resolve()
        .then(() => this.prepare({ retry }))
        .catch(() => 'denied')
        .then((r) => {
          this.#pending = null;
          if (r === 'allowed') this.#ready = true;
          return r;
        });
    }
    return new Promise((resolve) => {
      if (signal?.aborted) return resolve('aborted');
      signal?.addEventListener('abort', () => resolve('aborted'), { once: true });
      this.#pending.then(resolve);
    });
  }

  /**
   * 한 번의 발화를 듣는다.
   * 결과: {kind:'speech', text} | {kind:'silence'} | {kind:'blocked', error} | {kind:'aborted'} | {kind:'error', error} | {kind:'unsupported'}
   */
  async listen(options = {}) {
    if (!this.Ctor) return { kind: 'unsupported' };
    if (this.prepare && !this.#ready) {
      const r = await this.#permission(options.signal);
      if (r === 'aborted') return { kind: 'aborted' };
      if (r !== 'allowed') return { kind: 'blocked', error: 'not-allowed' };
    }
    return this.#listenOnce(options);
  }

  #listenOnce({ signal, onInterim, silenceMs = 9000, maxMs = 30000 } = {}) {
    return new Promise((resolve) => {
      if (signal?.aborted) return resolve({ kind: 'aborted' });

      const rec = new this.Ctor();
      rec.lang = this.lang;
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;

      let finalText = '';
      let interimText = '';
      let error = null;
      let heard = false;
      let done = false;
      let endTimer = 0;

      const finish = (result) => {
        if (done) return;
        done = true;
        clearTimeout(silenceTimer);
        clearTimeout(capTimer);
        clearTimeout(endTimer);
        signal?.removeEventListener('abort', onAbort);
        rec.onspeechstart = rec.onresult = rec.onerror = rec.onend = null;
        finalText = '';
        interimText = '';
        resolve(result);
      };
      const onAbort = () => {
        try {
          rec.abort();
        } catch {
          // 무시
        }
        finish({ kind: 'aborted' });
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      const silenceTimer = setTimeout(() => {
        if (heard) return;
        try {
          rec.abort();
        } catch {
          // 무시
        }
        finish({ kind: 'silence' });
      }, silenceMs);
      const capTimer = setTimeout(() => {
        try {
          rec.stop();
        } catch {
          // 무시
        }
        // stop 뒤에도 onend가 오지 않으면 들은 데까지로 끝낸다.
        if (done) return;
        endTimer = setTimeout(() => {
          const text = (finalText || interimText).trim();
          finish(text ? { kind: 'speech', text } : { kind: 'silence' });
        }, 1500);
      }, maxMs);

      rec.onspeechstart = () => {
        heard = true;
      };
      rec.onresult = (e) => {
        heard = true;
        interimText = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) finalText += r[0].transcript;
          else interimText += r[0].transcript;
        }
        onInterim?.((finalText + interimText).trim());
      };
      rec.onerror = (e) => {
        error = e.error;
      };
      rec.onend = () => {
        const text = (finalText || interimText).trim();
        if (text) return finish({ kind: 'speech', text });
        if (BLOCKING_ERRORS.has(error)) return finish({ kind: 'blocked', error });
        if (error === 'aborted') return finish({ kind: 'aborted' });
        if (!error || error === 'no-speech') return finish({ kind: 'silence' });
        return finish({ kind: 'error', error });
      };

      try {
        rec.start();
      } catch (err) {
        finish({ kind: 'error', error: String(err?.name || err) });
      }
    });
  }
}
