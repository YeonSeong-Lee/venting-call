// 상대가 할 말(지금은 인사말)을 "말할 수 있는 문장" 단위로 끊는다.
// 문장 경계는 언제나 누적 버퍼에서 찾는다. 조각이 어디서 잘려 들어와도 결과가 같아야 하기 때문이다.

// 문장부호 뒤에 공백이 와야 경계로 본다. "3.5"나 아직 덜 온 "..." 은 끊지 않는다.
const BOUNDARY = /[.!?…。？！]+["'”’)\]]*(?=\s)|\n+/;
const EMOJI = /\p{Extended_Pictographic}️?/gu;

/** 화면 자막용 정리: 마크다운 기호와 이모지를 지운다. */
export function cleanCaption(text) {
  return String(text)
    .replace(EMOJI, '')
    .replace(/[*_`#|]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** TTS용 정리: 자막 정리에 더해 읽으면 어색한 기호를 지운다. */
export function speechText(caption) {
  return caption.replace(/[~^]+/g, '').replace(/\s+/g, ' ').trim();
}

export class SentenceChunker {
  constructor({ softLimit = 90 } = {}) {
    this.buf = '';
    this.softLimit = softLimit;
  }

  /** 새 조각을 넣고, 완성된 문장들을 돌려준다. */
  push(delta) {
    this.buf += delta;
    const out = [];
    for (;;) {
      const m = BOUNDARY.exec(this.buf);
      let end = -1;
      if (m) {
        end = m.index + m[0].length;
      } else if (this.buf.length > this.softLimit) {
        // 마침표 없이 길게 이어지는 문장은 쉼표에서 끊어 말하기 시작을 앞당긴다.
        const comma = this.buf.lastIndexOf(', ', this.softLimit);
        if (comma > 20) end = comma + 1;
      }
      if (end < 0) break;
      const sentence = cleanCaption(this.buf.slice(0, end));
      this.buf = this.buf.slice(end);
      if (sentence) out.push(sentence);
    }
    return out;
  }

  /** 글이 끝났을 때 남은 글을 내보낸다. */
  flush() {
    const rest = cleanCaption(this.buf);
    this.buf = '';
    return rest ? [rest] : [];
  }
}
