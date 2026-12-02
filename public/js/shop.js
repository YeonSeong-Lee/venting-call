import { makePurchases, onBack } from './platform.js';
import { createPersonalData, MemoryDraft } from './personal-data.js';
import { PRODUCT_PRICE_LABEL } from './purchases.js';

const DETAILS = {
  memory: {
    title: '전화 내용 기억하기',
    description: '한 번 구매하면 통화마다 저장을 선택할 수 있어요. 선택한 통화에서 보낸 글과 확정된 자막만 이 기기에 남아요. 음성은 녹음하지 않아요. 앱이나 브라우저 데이터를 지우면 저장한 내용도 사라져요.',
  },
  keypad: {
    title: '전화 키패드 바꾸기',
    description: '라일락, 민트, 복숭아 키패드를 모두 열어요. 한 번 구매하면 언제든 바꿀 수 있어요. 아래에서 모양을 골라 보세요.',
  },
};

export function setupShop() {
  const $ = (id) => document.getElementById(id);
  const data = createPersonalData();
  const purchases = makePurchases(data);
  const draft = new MemoryDraft();
  const sheet = $('product-sheet');
  const memoriesSheet = $('memories-sheet');
  let selectedProduct = 'memory';
  let selectedTheme = 'default';
  let appliedTheme = 'default';
  let pendingMemory = null;
  let remembering = false;
  let releaseBack = () => {};
  let localMessage = '';
  try { appliedTheme = selectedTheme = data.theme(); } catch { /* 기본 키패드로 시작한다. */ }

  function applyTheme() {
    document.documentElement.dataset.keypadTheme = purchases.state.owned.has('keypad') ? appliedTheme : 'default';
  }
  function renderRememberChoice() {
    const chosen = $('remember-call').checked;
    $('intro-promise').replaceChildren(
      document.createTextNode(chosen ? '이번 통화는' : '가상 전화에 털어놓고,'),
      document.createElement('br'),
      document.createTextNode(chosen ? '글과 자막을 기억해요' : '끊으면 지워져요'),
    );
  }
  $('remember-call').addEventListener('change', renderRememberChoice);
  function render() {
    const { owned, available, loading, busy, message } = purchases.state;
    $('memory-price').textContent = owned.has('memory') ? '구매 완료' : PRODUCT_PRICE_LABEL;
    $('keypad-price').textContent = owned.has('keypad') ? '구매 완료' : PRODUCT_PRICE_LABEL;
    $('remember-option').hidden = !owned.has('memory');
    document.documentElement.dataset.memoryOwned = String(owned.has('memory'));
    if (!owned.has('memory')) $('remember-call').checked = false;
    renderRememberChoice();
    $('product-title').textContent = DETAILS[selectedProduct].title;
    $('product-description').textContent = DETAILS[selectedProduct].description;
    $('product-price').textContent = owned.has(selectedProduct) ? '구매한 기능이에요' : `${PRODUCT_PRICE_LABEL} · 한 번 구매`;
    $('theme-options').hidden = selectedProduct !== 'keypad';
    $('show-memories').hidden = selectedProduct !== 'memory';
    for (const button of document.querySelectorAll('[data-theme-choice]')) {
      button.setAttribute('aria-pressed', String(button.dataset.themeChoice === selectedTheme));
      button.disabled = busy;
    }
    const buy = $('buy-product');
    const isOwned = owned.has(selectedProduct);
    buy.hidden = isOwned && selectedProduct === 'memory';
    buy.disabled = busy || loading || (!isOwned && !available.has(selectedProduct));
    buy.textContent = busy ? '결제 확인 중…' : loading ? '구매 내역 확인 중…' : isOwned
      ? '이 키패드 적용하기' : available.has(selectedProduct) ? `${PRODUCT_PRICE_LABEL}에 구매하기` : '판매 준비 중';
    $('restore-purchases').disabled = busy || loading;
    $('close-product').disabled = busy;
    $('show-memories').disabled = busy;
    $('product-status').textContent = localMessage || message || (!isOwned && !available.has(selectedProduct)
      ? '이 상품은 아직 구매할 수 없어요. 통화는 바로 이용할 수 있어요.' : '');
    applyTheme();
  }
  function showDialog(dialog) {
    releaseBack();
    dialog.showModal();
    releaseBack = onBack(() => {
      if (!purchases.state.busy) dialog.close();
    });
  }
  for (const dialog of [sheet, memoriesSheet]) {
    dialog.addEventListener('cancel', (event) => {
      if (purchases.state.busy) event.preventDefault();
    });
    dialog.addEventListener('close', () => {
      // 다른 시트가 바로 열렸다면 그 시트의 뒤로가기 처리를 유지한다.
      if (!sheet.open && !memoriesSheet.open) {
        releaseBack();
        releaseBack = () => {};
      }
    });
  }
  async function openProduct(id) {
    selectedProduct = id;
    selectedTheme = appliedTheme;
    localMessage = '';
    render();
    showDialog(sheet);
    await purchases.refresh();
  }
  $('open-memory').addEventListener('click', () => openProduct('memory'));
  $('open-keypad').addEventListener('click', () => openProduct('keypad'));
  $('close-product').addEventListener('click', () => sheet.close());
  $('close-memories').addEventListener('click', () => memoriesSheet.close());
  memoriesSheet.addEventListener('close', () => {
    pendingMemory = null;
    $('pending-memory-text').value = '';
    $('memories-list').replaceChildren();
  });
  for (const button of document.querySelectorAll('[data-theme-choice]')) {
    button.addEventListener('click', () => {
      selectedTheme = button.dataset.themeChoice;
      localMessage = purchases.state.owned.has('keypad') ? '적용하기를 누르면 키패드가 바뀌어요.' : '구매하면 세 가지 키패드를 모두 사용할 수 있어요.';
      render();
    });
  }
  $('buy-product').addEventListener('click', async () => {
    localMessage = '';
    try {
      await purchases.buy(selectedProduct);
      if (selectedProduct === 'keypad') {
        data.setTheme(selectedTheme);
        appliedTheme = selectedTheme;
        localMessage = '키패드를 바꿨어요.';
      } else {
        localMessage = '구매했어요. 통화 전에 ‘이번 통화의 글과 자막 저장’을 선택해 주세요.';
      }
    } catch (error) { localMessage = error.code === 'USER_CANCELED' ? '결제를 취소했어요.' : error.message || '구매를 완료하지 못했어요.'; }
    render();
  });
  $('restore-purchases').addEventListener('click', async () => {
    localMessage = '';
    await purchases.refresh();
    localMessage = purchases.state.message || (purchases.state.owned.size ? '구매한 기능을 복원했어요.' : '복원할 구매 내역이 없어요.');
    render();
  });

  function renderMemories() {
    $('pending-memory').hidden = !pendingMemory;
    $('pending-memory-text').value = pendingMemory?.text || '';
    $('close-memories').textContent = pendingMemory ? '저장하지 않고 닫기' : '닫기';
    const list = $('memories-list');
    list.replaceChildren();
    try {
      const entries = data.memories();
      $('memories-status').textContent = entries.length ? '' : '아직 기억한 통화가 없어요.';
      for (const entry of entries) {
        const article = document.createElement('article');
        article.className = 'memory-entry';
        const time = document.createElement('time');
        time.dateTime = entry.createdAt;
        time.textContent = new Date(entry.createdAt).toLocaleString('ko-KR');
        const text = document.createElement('p');
        text.textContent = entry.text;
        const remove = document.createElement('button');
        remove.className = 'memory-delete';
        remove.type = 'button';
        remove.textContent = '이 통화 삭제';
        remove.addEventListener('click', () => {
          try {
            data.deleteMemory(entry.id);
            renderMemories();
            $('memories-status').textContent = '통화 내용을 삭제했어요.';
            $('close-memories').focus();
          } catch { $('memories-status').textContent = '삭제하지 못했어요. 다시 시도해 주세요.'; }
        });
        article.append(time, text, remove);
        list.append(article);
      }
    } catch { $('memories-status').textContent = '저장된 내용을 읽지 못했어요. 기기의 저장 공간과 설정을 확인해 주세요.'; }
  }
  $('show-memories').addEventListener('click', () => {
    sheet.close();
    renderMemories();
    showDialog(memoriesSheet);
  });
  $('retry-memory').addEventListener('click', () => {
    if (!pendingMemory) return;
    try {
      data.saveMemory(pendingMemory);
      pendingMemory = null;
      renderMemories();
      $('memories-status').textContent = '통화 내용을 저장했어요.';
    } catch { $('memories-status').textContent = '아직 저장할 수 없어요. 필요한 글은 복사해 두세요.'; }
  });
  purchases.subscribe(render);
  render();
  void purchases.refresh();
  window.addEventListener('pageshow', (event) => { if (event.persisted) void purchases.refresh(); });

  return {
    startCall() {
      remembering = purchases.state.owned.has('memory') && $('remember-call').checked;
      $('remember-call').checked = false;
      renderRememberChoice();
      $('shop-inline-status').textContent = '';
      if (remembering) {
        try { data.checkWritable(); }
        catch {
          $('shop-inline-status').textContent = '저장 공간을 확인하지 못했어요. 저장 선택을 끄면 바로 통화할 수 있어요.';
          $('remember-call').checked = true;
          renderRememberChoice();
          return false;
        }
      }
      draft.start(remembering);
      $('remember-indicator').textContent = remembering ? '글·자막 기기 저장' : '저장 안 함';
      return true;
    },
    caption(caption) { draft.append(caption); },
    endCall() {
      const entry = draft.finish();
      if (!remembering) return { retained: false, message: '통화 내용이 지워졌어요' };
      if (!entry) return { retained: true, message: '저장할 글이나 확정된 자막이 없어요' };
      try {
        data.saveMemory(entry);
        return { retained: true, message: '이번 통화의 글과 자막을 저장했어요' };
      } catch {
        pendingMemory = entry;
        return { retained: true, message: '기기에 저장하지 못했어요. 통화 후 다시 시도할 수 있어요' };
      }
    },
    finishCall() {
      remembering = false;
      $('remember-indicator').textContent = '저장 안 함';
      if (pendingMemory) {
        renderMemories();
        showDialog(memoriesSheet);
      }
    },
    isDialogOpen() { return sheet.open || memoriesSheet.open; },
    dispose() {
      purchases.dispose();
      draft.clear();
      pendingMemory = null;
      $('pending-memory-text').value = '';
      $('memories-list').replaceChildren();
    },
  };
}
