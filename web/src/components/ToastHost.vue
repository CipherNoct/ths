<template>
  <div class="toast-host" aria-live="polite">
    <div v-for="t in app.toasts" :key="t.id" class="toast" :class="t.level">
      <div class="grow">
        <div class="toast-title">{{ t.title }}</div>
        <div v-if="t.message" class="toast-msg">{{ t.message }}</div>
        <div v-if="t.actionLabel || t.actionTo" class="toast-actions">
          <button v-if="t.actionLabel && t.alertId" class="btn btn-xs btn-primary" @click="app.ackAlert(t.alertId)">{{ t.actionLabel }}</button>
          <router-link v-if="t.actionTo" class="btn btn-xs" :to="t.actionTo" @click="app.dismissToast(t.id)">查看</router-link>
        </div>
      </div>
      <button class="icon-btn" style="width:22px;height:22px" aria-label="关闭" @click="app.dismissToast(t.id)"><X :size="13" /></button>
    </div>
  </div>
</template>
<script setup lang="ts">
import { X } from 'lucide-vue-next';
import { useAppStore } from '@/stores/app';
const app = useAppStore();
</script>
