// 선택해 남긴 글만 이 기기에 보관한다. 전화번호·음성 원본은 저장하지 않는다.
const MEMORIES = 'venting:memories:v1';
const THEME = 'venting:keypad-theme:v1';
const GRANTS = 'venting:purchase-grants:v1';
export const THEMES = ['default', 'lilac', 'mint', 'peach'];

export function createPersonalData(getStorage = () => localStorage) {
  const read = (key, fallback) => {
    const value = getStorage().getItem(key);
    return value === null ? fallback : JSON.parse(value);
  };
  const write = (key, value) => getStorage().setItem(key, JSON.stringify(value));
  const memories = () => {
    const rows = read(MEMORIES, []);
    if (!Array.isArray(rows) || rows.some((row) => !row || typeof row.id !== 'string' ||
      typeof row.text !== 'string' || typeof row.createdAt !== 'string' || !Number.isFinite(Date.parse(row.createdAt)))) {
      throw new Error('저장된 내용을 읽을 수 없어요.');
    }
    return rows;
  };
  return {
    checkWritable() {
      const storage = getStorage();
      const key = `venting:storage-check:${globalThis.crypto.randomUUID()}`;
      storage.setItem(key, '1');
      storage.removeItem(key);
    },
    memories,
    saveMemory(entry) {
      const rows = memories();
      // 재시도해도 같은 통화를 중복 저장하지 않는다.
      if (!rows.some((row) => row.id === entry.id)) write(MEMORIES, [entry, ...rows]);
    },
    deleteMemory(id) { write(MEMORIES, memories().filter((row) => row.id !== id)); },
    theme() {
      const value = read(THEME, 'default');
      return THEMES.includes(value) ? value : 'default';
    },
    setTheme(value) {
      if (!THEMES.includes(value)) throw new Error('알 수 없는 키패드예요.');
      write(THEME, value);
    },
    grant(product, orderId) {
      if (!['memory', 'keypad'].includes(product) || typeof orderId !== 'string' || !orderId) {
        throw new Error('구매를 확인하지 못했어요.');
      }
      const grants = read(GRANTS, {});
      if (!grants || typeof grants !== 'object' || Array.isArray(grants)) throw new Error('구매 기록을 읽을 수 없어요.');
      // 중단된 지급을 복구하기 위한 기록. 소유 권한은 항상 토스 주문 목록으로 확인한다.
      write(GRANTS, { ...grants, [product]: orderId });
    },
  };
}

export class MemoryDraft {
  #lines = [];
  #enabled = false;
  #createdAt = '';
  start(enabled) {
    this.clear();
    this.#enabled = enabled;
    this.#createdAt = new Date().toISOString();
  }
  append({ who, text, interim }) {
    if (this.#enabled && who === 'me' && !interim && text?.trim()) this.#lines.push(text.trim());
  }
  finish() {
    const entry = this.#enabled && this.#lines.length ? {
      id: globalThis.crypto.randomUUID(), createdAt: this.#createdAt, text: this.#lines.join('\n\n'),
    } : null;
    this.clear();
    return entry;
  }
  clear() { this.#enabled = false; this.#lines = []; this.#createdAt = ''; }
}
