<template>
  <Modal :model-value="modelValue" :title="title" :width="460" @update:model-value="v => emit('update:modelValue', v)">
    <form class="stack" @submit.prevent="submit">
      <div class="row" style="gap:8px">
        <div class="field grow">
          <label class="field-label">代码</label>
          <input v-model="form.code" class="input mono" :disabled="mode === 'sell'" placeholder="6 位代码" />
        </div>
        <div class="field grow">
          <label class="field-label">名称</label>
          <input v-model="form.name" class="input" placeholder="自动解析" />
        </div>
      </div>
      <div class="form-grid">
        <div class="field">
          <label class="field-label">数量（股）</label>
          <input v-model="form.qty" class="input mono" type="number" min="0" step="100" placeholder="100" />
        </div>
        <div class="field">
          <label class="field-label">价格</label>
          <input v-model="form.price" class="input mono" type="number" step="any" :placeholder="pricePlaceholder" />
        </div>
        <div class="field" v-if="mode === 'buy'">
          <label class="field-label">固化止损价（留空按支撑/ATR自动）</label>
          <input v-model="form.stop" class="input mono" type="number" step="any" :placeholder="stopPlaceholder" />
        </div>
        <div class="field">
          <label class="field-label">成交日期</label>
          <input v-model="form.date" class="input mono" type="date" />
        </div>
        <div class="field">
          <label class="field-label">费用（留空自动估算）</label>
          <input v-model="form.fee" class="input mono" type="number" step="0.01" placeholder="自动" />
        </div>
        <div class="field">
          <label class="field-label">备注</label>
          <input v-model="form.note" class="input" placeholder="可选" />
        </div>
      </div>
      <div class="panel" style="background:var(--bg-inset);padding:8px 10px;font-size:12px">
        <div class="row justify-between"><span class="muted">成交金额</span><span class="mono">{{ fmtAmount(amount) }}</span></div>
        <div class="row justify-between"><span class="muted">预计费用</span><span class="mono">{{ fmtPrice(estFee) }}</span></div>
        <div v-if="mode === 'buy'" class="muted" style="margin-top:4px;font-size:11.5px">建仓未填止损时自动按「支撑位与 ATR×2 取更远者」固化；单票 ≤20%、单笔风险 ≤2% 为铁律提示。</div>
        <div v-else class="muted" style="margin-top:4px;font-size:11.5px">A 股 T+1：当日买入不可卖；成本按先进先摊薄计算。</div>
      </div>
      <div v-if="error" class="field-error">{{ error }}</div>
      <div v-if="warnings.length" class="warn-banner" style="margin:0">
        <div class="col"><div v-for="(w, i) in warnings" :key="i">{{ w }}</div></div>
      </div>
      <div class="row" style="justify-content:flex-end;gap:8px;margin-top:2px">
        <button type="button" class="btn" @click="emit('update:modelValue', false)">取消</button>
        <button type="submit" class="btn btn-primary" :disabled="busy">{{ busy ? '提交中…' : (mode === 'buy' ? (isAdd ? '确认建仓' : '确认买入') : '确认卖出') }}</button>
      </div>
    </form>
  </Modal>
</template>

<script setup lang="ts">
import { reactive, ref, computed, watch, onMounted } from 'vue';
import Modal from './Modal.vue';
import { api } from '@/api/rest';
import { useAppStore } from '@/stores/app';
import { fmtAmount, fmtPrice, fmtPriceFor, priceDigits, bjToday } from '@/composables/useFormat';

const props = withDefaults(defineProps<{
  modelValue: boolean;
  mode?: 'buy' | 'sell';
  code?: string;
  name?: string;
  defaultPrice?: number | null;
  isAdd?: boolean;
  defaultQty?: number | null;
  defaultStop?: number | null;
}>(), { mode: 'buy', code: '', name: '', defaultPrice: null, isAdd: false, defaultQty: null, defaultStop: null });
const emit = defineEmits<{ (e: 'update:modelValue', v: boolean): void; (e: 'done', r: any): void }>();
const app = useAppStore();
const form = reactive({ code: '', name: '', qty: '', price: '', stop: '', date: '', fee: '', note: '' });
const busy = ref(false);
const error = ref('');
const warnings = ref<string[]>([]);
const pricePlaceholder = computed(() => priceDigits(form.code) === 3 ? '0.000' : '0.00');
const stopPlaceholder = computed(() => priceDigits(form.code) === 3 ? '自动计算（3 位小数）' : '自动计算');
const title = computed(() => props.mode === 'sell' ? (props.defaultQty && Number(form.qty) >= props.defaultQty ? '清仓卖出' : '减仓卖出') : (props.isAdd ? '建仓' : '加仓买入'));

watch(() => props.modelValue, open => {
  if (!open) return;
  error.value = ''; warnings.value = [];
  form.code = props.code || '';
  form.name = props.name || '';
  form.qty = props.mode === 'sell' ? String(props.defaultQty || '') : '100';
  form.price = props.defaultPrice != null ? String(props.defaultPrice) : '';
  form.stop = props.defaultStop != null ? String(props.defaultStop) : '';
  form.date = bjToday();
  form.fee = '';
  form.note = '';
});
onMounted(() => {
  if (props.modelValue) { form.code = props.code || ''; form.name = props.name || ''; form.date = bjToday(); }
});

const amount = computed(() => (Number(form.qty) || 0) * (Number(form.price) || 0));
const estFee = computed(() => {
  const a = amount.value;
  if (!(a > 0)) return 0;
  const comm = Math.max(5, a * 0.00025);
  const transfer = a * 0.00001;
  const stamp = props.mode === 'sell' ? a * 0.0005 : 0;
  return comm + transfer + stamp;
});

async function submit() {
  if (busy.value) return;
  error.value = ''; warnings.value = [];
  if (!/^\d{6}$/.test(form.code.trim())) { error.value = '请输入 6 位股票代码'; return; }
  if (!(Number(form.qty) > 0)) { error.value = '数量必须为正数'; return; }
  if (!(Number(form.price) > 0)) { error.value = '价格必须为正数'; return; }
  busy.value = true;
  try {
    const body: any = {
      code: form.code.trim(), name: form.name.trim() || undefined, qty: Number(form.qty), price: Number(form.price),
      date: form.date || undefined, note: form.note || undefined,
    };
    if (form.fee !== '') body.fee = Number(form.fee);
    if (props.mode === 'buy' && form.stop !== '') body.stop = Number(form.stop);
    const r = props.mode === 'sell' ? await api.post('/positions/sell', body) : await api.post('/positions', body);
    if (r && Array.isArray(r.warnings) && r.warnings.length) warnings.value = r.warnings;
    if (props.mode === 'sell') {
      app.toast({ level: 'success', title: `卖出成功 ${body.code}`, message: `本笔实现盈亏 ${fmtAmount(r.realized)} 元${r.closed ? '（已清仓）' : ''}` });
    } else {
      app.toast({ level: 'success', title: `${props.isAdd ? '建仓' : '加仓'}成功 ${body.code}`, message: `持仓 ${r.position.qty} 股 · 均价 ${fmtPriceFor(r.position.avgCost, body.code)} · 止损 ${fmtPriceFor(r.position.stopPrice, body.code)}` });
    }
    emit('done', r);
    if (warnings.value.length) app.toast({ level: 'info', title: '已提交（有提示）', message: warnings.value.join('；') });
    emit('update:modelValue', false);
  } catch (e: any) {
    error.value = e.message || '提交失败';
  } finally { busy.value = false; }
}
</script>
