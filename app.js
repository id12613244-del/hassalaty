'use strict';

const STORAGE_KEY = 'hassalaty-pwa-v1';
const $ = (id) => document.getElementById(id);

const setupView = $('setupView');
const savingsView = $('savingsView');
const rowsHost = $('denominationRows');
const setupTotal = $('setupTotal');
const setupCount = $('setupCount');
const setupError = $('setupError');
const savingsGrid = $('savingsGrid');
const dialog = $('confirmDialog');
const toast = $('toast');

let state = loadState();
let mode = state ? 'savings' : 'setup';
let editing = false;
let toastTimer = null;
let pendingDialogAction = null;
let deferredInstallPrompt = null;

function formatNumber(value) {
  return new Intl.NumberFormat('ar-EG', { maximumFractionDigits: 2 }).format(value);
}

function formatMoney(value) {
  return formatNumber(value);
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.items) || !Array.isArray(parsed.rows)) return null;
    parsed.undoStack = Array.isArray(parsed.undoStack) ? parsed.undoStack : [];
    parsed.items = parsed.items.filter(item => item && typeof item.id === 'string' && Number.isFinite(item.value) && item.value > 0).map(item => ({
      id: item.id,
      value: item.value,
      collected: Boolean(item.collected)
    }));
    parsed.rows = parsed.rows.filter(row => row && Number.isFinite(row.value) && row.value > 0 && Number.isInteger(row.count) && row.count > 0);
    parsed.undoStack = parsed.undoStack.filter(id => parsed.items.some(item => item.id === id && item.collected));
    return parsed.items.length && parsed.rows.length ? parsed : null;
  } catch (error) {
    console.warn('تعذر قراءة بيانات الحصالة:', error);
    return null;
  }
}

function persist() {
  if (!state) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (error) {
    showToast('مساحة التخزين غير كافية لحفظ البيانات.');
    console.error('تعذر حفظ بيانات الحصالة:', error);
  }
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2300);
}

function addDenominationRow(value = '', count = '') {
  const row = document.createElement('div');
  row.className = 'denomination-row';

  const valueInput = document.createElement('input');
  valueInput.type = 'number';
  valueInput.min = '0.01';
  valueInput.max = '1000000';
  valueInput.step = '0.01';
  valueInput.inputMode = 'decimal';
  valueInput.placeholder = 'مثلاً ٥٠';
  valueInput.setAttribute('aria-label', 'قيمة الفئة بالجنيه');
  valueInput.value = value;

  const countInput = document.createElement('input');
  countInput.type = 'number';
  countInput.min = '1';
  countInput.max = '5000';
  countInput.step = '1';
  countInput.inputMode = 'numeric';
  countInput.placeholder = 'مثلاً ١٠';
  countInput.setAttribute('aria-label', 'عدد المربعات من هذه الفئة');
  countInput.value = count;

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'remove-row';
  remove.textContent = '×';
  remove.setAttribute('aria-label', 'حذف الفئة');
  remove.addEventListener('click', () => {
    row.remove();
    if (!rowsHost.children.length) addDenominationRow();
    updateSetupSummary();
  });

  valueInput.addEventListener('input', updateSetupSummary);
  countInput.addEventListener('input', updateSetupSummary);
  row.append(valueInput, countInput, remove);
  rowsHost.appendChild(row);
  updateSetupSummary();
}

function readRows() {
  const result = [];
  const nodes = [...rowsHost.querySelectorAll('.denomination-row')];
  for (let index = 0; index < nodes.length; index += 1) {
    const inputs = nodes[index].querySelectorAll('input');
    const valueText = inputs[0].value.trim();
    const countText = inputs[1].value.trim();
    if (!valueText && !countText) continue;
    const value = Number(valueText);
    const count = Number(countText);
    if (!Number.isFinite(value) || value <= 0 || value > 1000000) {
      return { error: `راجع قيمة الفئة في الصف رقم ${index + 1}. لازم تكون أكبر من صفر.` };
    }
    if (!Number.isInteger(count) || count <= 0 || count > 5000) {
      return { error: `راجع العدد في الصف رقم ${index + 1}. لازم يكون عددًا صحيحًا من ١ إلى ٥٠٠٠.` };
    }
    result.push({ value: Math.round(value * 100) / 100, count });
  }
  if (!result.length) return { error: 'أضف فئة واحدة على الأقل وحدد قيمتها وعدد المربعات.' };
  const totalCount = result.reduce((sum, row) => sum + row.count, 0);
  const totalValue = result.reduce((sum, row) => sum + row.value * row.count, 0);
  if (totalCount > 2000) return { error: 'إجمالي عدد المربعات كبير جدًا. الحد الأقصى ٢٠٠٠ مربع.' };
  if (!Number.isFinite(totalValue) || totalValue > 1000000000) return { error: 'إجمالي المبلغ كبير جدًا. قلّل القيم أو الأعداد.' };
  return { rows: result, totalCount, totalValue };
}

function updateSetupSummary() {
  const result = readRows();
  if (result.error) {
    setupTotal.textContent = '—';
    setupCount.textContent = '—';
    return;
  }
  setupTotal.textContent = `${formatMoney(result.totalValue)} جنيه`;
  setupCount.textContent = formatNumber(result.totalCount);
}

function shuffle(items) {
  for (let index = items.length - 1; index > 0; index -= 1) {
    const randomIndex = Math.floor(Math.random() * (index + 1));
    [items[index], items[randomIndex]] = [items[randomIndex], items[index]];
  }
  return items;
}

function buildItems(rows) {
  const items = [];
  rows.forEach(row => {
    for (let i = 0; i < row.count; i += 1) {
      items.push({ id: createId(), value: row.value, collected: false });
    }
  });
  return shuffle(items);
}

function createId() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

function createSavings() {
  setupError.hidden = true;
  const result = readRows();
  if (result.error) {
    setupError.textContent = result.error;
    setupError.hidden = false;
    return;
  }
  state = {
    rows: result.rows,
    items: buildItems(result.rows),
    undoStack: [],
    createdAt: new Date().toISOString()
  };
  persist();
  mode = 'savings';
  editing = false;
  $('createBtn').innerHTML = 'إنشاء الحصالة <span aria-hidden="true">←</span>';
  $('cancelEditBtn').hidden = true;
  render();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function totals() {
  const target = state.items.reduce((sum, item) => sum + item.value, 0);
  const saved = state.items.reduce((sum, item) => sum + (item.collected ? item.value : 0), 0);
  const collected = state.items.reduce((sum, item) => sum + (item.collected ? 1 : 0), 0);
  return { target, saved, collected, remaining: state.items.length - collected };
}

function renderSavings() {
  const { target, saved, collected, remaining } = totals();
  const percent = target > 0 ? Math.min(100, (saved / target) * 100) : 0;
  $('savedTotal').textContent = formatMoney(saved);
  $('targetTotal').textContent = `الهدف: ${formatMoney(target)} جنيه`;
  $('progressPercent').textContent = `${formatNumber(percent)}٪ من الهدف`;
  $('progressFill').style.width = `${percent}%`;
  $('progressTrack').setAttribute('aria-valuenow', String(Math.round(percent)));
  $('collectedCount').textContent = formatNumber(collected);
  $('remainingCount').textContent = formatNumber(remaining);
  $('gridCounter').textContent = `${formatNumber(collected)} / ${formatNumber(state.items.length)}`;
  $('undoBtn').disabled = state.undoStack.length === 0;
  $('completeBanner').hidden = remaining !== 0;

  const fragment = document.createDocumentFragment();
  state.items.forEach((item, index) => {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = `saving-tile${item.collected ? ' is-collected' : ''}`;
    tile.disabled = item.collected;
    tile.setAttribute('aria-label', item.collected ? `تم ادخار ${formatMoney(item.value)} جنيه` : `ادخار ${formatMoney(item.value)} جنيه`);
    tile.setAttribute('aria-pressed', String(item.collected));
    const amount = document.createElement('strong');
    amount.textContent = formatMoney(item.value);
    const caption = document.createElement('small');
    caption.textContent = item.collected ? 'تم الادخار' : 'اضغط للادخار';
    tile.append(amount, caption);
    tile.addEventListener('click', () => collectItem(item.id));
    fragment.appendChild(tile);
  });
  savingsGrid.replaceChildren(fragment);
}

function collectItem(id) {
  const item = state.items.find(entry => entry.id === id);
  if (!item || item.collected) return;
  item.collected = true;
  state.undoStack.push(id);
  persist();
  renderSavings();
  showToast(`اتضاف ${formatMoney(item.value)} جنيه للحصالة`);
}

function undoLast() {
  const id = state.undoStack.pop();
  if (!id) return;
  const item = state.items.find(entry => entry.id === id);
  if (item) item.collected = false;
  persist();
  renderSavings();
  showToast('تم التراجع عن آخر ضغطة');
}

function openDialog(title, message, action) {
  $('dialogTitle').textContent = title;
  $('dialogMessage').textContent = message;
  pendingDialogAction = action;
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else if (window.confirm(message)) runDialogAction();
}

function runDialogAction() {
  const action = pendingDialogAction;
  pendingDialogAction = null;
  if (typeof action === 'function') action();
}

function showSetup(prefill = null) {
  editing = Boolean(prefill);
  $('cancelEditBtn').hidden = !editing;
  $('createBtn').innerHTML = editing ? 'حفظ التعديلات وإنشاء جدول جديد <span aria-hidden="true">←</span>' : 'إنشاء الحصالة <span aria-hidden="true">←</span>';
  rowsHost.replaceChildren();
  const rows = prefill || [{ value: '', count: '' }];
  rows.forEach(row => addDenominationRow(row.value, row.count));
  setupError.hidden = true;
  setupView.hidden = false;
  savingsView.hidden = true;
  mode = 'setup';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function editDenominations() {
  const rows = state.rows.map(row => ({ ...row }));
  openDialog(
    'تعديل فئات الحصالة',
    'تعديل الفئات سيُنشئ جدولًا جديدًا ويبدأ التقدم من الصفر؛ لأن عدد وقيم المربعات ستتغير. هل تريد المتابعة؟',
    () => showSetup(rows)
  );
}

function resetProgress() {
  openDialog(
    'إعادة ضبط التقدم',
    'سيتم إلغاء كل المربعات التي سجلتها والبدء من الصفر، مع الاحتفاظ بنفس الفئات والجدول. هل أنت متأكد؟',
    () => {
      state.items.forEach(item => { item.collected = false; });
      state.undoStack = [];
      persist();
      renderSavings();
      showToast('رجعنا الحصالة للصفر');
    }
  );
}

function render() {
  if (state && mode === 'savings') {
    setupView.hidden = true;
    savingsView.hidden = false;
    renderSavings();
  } else {
    savingsView.hidden = true;
    setupView.hidden = false;
  }
}

$('addRowBtn').addEventListener('click', () => addDenominationRow());
$('createBtn').addEventListener('click', createSavings);
$('cancelEditBtn').addEventListener('click', () => {
  editing = false;
  mode = 'savings';
  $('cancelEditBtn').hidden = true;
  $('createBtn').innerHTML = 'إنشاء الحصالة <span aria-hidden="true">←</span>';
  render();
});
$('undoBtn').addEventListener('click', undoLast);
$('editBtn').addEventListener('click', editDenominations);
$('resetBtn').addEventListener('click', resetProgress);
$('dialogConfirm').addEventListener('click', (event) => {
  event.preventDefault();
  dialog.close('confirm');
  runDialogAction();
});
dialog.addEventListener('close', () => {
  if (dialog.returnValue !== 'confirm') pendingDialogAction = null;
});

// Restore the saved session, or show the initial setup screen.
if (state) {
  render();
} else {
  addDenominationRow(50, 10);
  render();
}

// PWA installation prompt (supported browsers only).
window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  $('installBtn').hidden = false;
});
$('installBtn').addEventListener('click', async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
  $('installBtn').hidden = true;
});
window.addEventListener('appinstalled', () => {
  $('installBtn').hidden = true;
  showToast('تم تثبيت حصّالتي بنجاح');
});

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(error => console.warn('تعذر تسجيل Service Worker:', error));
  });
}
