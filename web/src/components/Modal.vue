<template>
  <Teleport to="body">
    <div v-if="modelValue" class="overlay-backdrop" @mousedown.self="close">
      <div ref="box" class="modal-wrap" :style="{ width: width + 'px' }" role="dialog" aria-modal="true" :aria-label="title || '对话框'" tabindex="-1">
        <div class="modal-head">
          <span>{{ title }}</span>
          <button class="icon-btn" @click="close" aria-label="关闭"><X :size="16" /></button>
        </div>
        <div class="modal-body"><slot /></div>
        <div class="modal-foot" v-if="$slots.footer"><slot name="footer" /></div>
      </div>
    </div>
  </Teleport>
</template>
<script setup lang="ts">
import { ref, watch, nextTick, onBeforeUnmount } from 'vue';
import { X } from 'lucide-vue-next';
const props = withDefaults(defineProps<{ modelValue: boolean; title?: string; width?: number; dismissOnBackdrop?: boolean }>(), { title: '', width: 520, dismissOnBackdrop: true });
const emit = defineEmits<{ (e: 'update:modelValue', v: boolean): void }>();
const box = ref<HTMLElement | null>(null);
let lastFocus: HTMLElement | null = null;

function close() { emit('update:modelValue', false); }
function focusables(): HTMLElement[] {
  if (!box.value) return [];
  return Array.from(box.value.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'))
    .filter(el => !el.hasAttribute('disabled') && el.offsetParent !== null);
}
function onKey(e: KeyboardEvent) {
  if (!props.modelValue) return;
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
  if (e.key === 'Tab') {
    const list = focusables();
    if (!list.length) { e.preventDefault(); box.value?.focus(); return; }
    const first = list[0], last = list[list.length - 1];
    const active = document.activeElement as HTMLElement | null;
    if (e.shiftKey && (active === first || active === box.value)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
  }
}
watch(() => props.modelValue, open => {
  if (open) {
    lastFocus = document.activeElement as HTMLElement | null;
    window.addEventListener('keydown', onKey, true);
    nextTick(() => {
      const list = focusables();
      (list[0] || box.value)?.focus();
    });
  } else {
    window.removeEventListener('keydown', onKey, true);
    if (lastFocus && typeof lastFocus.focus === 'function') { try { lastFocus.focus(); } catch (e) { /* ignore */ } }
    lastFocus = null;
  }
});
onBeforeUnmount(() => window.removeEventListener('keydown', onKey, true));
</script>
