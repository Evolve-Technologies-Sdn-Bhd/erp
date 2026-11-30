<script setup lang="ts">
import { computed } from 'vue'

/**
 * A number that rolls digit by digit (MES RollingNumber), keyed by place from the right, so digits that did not
 * change hold still. A larger value rises from below.
 */
const props = withDefaults(defineProps<{ text: string; dir?: number }>(), { dir: 1 })
const chars = computed(() => [...props.text])
</script>

<template>
  <span class="roll" :style="{ '--dir': dir }">
    <span class="sr-only">{{ text }}</span>
    <span class="roll-digits" aria-hidden="true">
      <span v-for="(c, i) in chars" :key="chars.length - i" class="roll-slot">
        <Transition name="roll"><span :key="c" class="roll-char">{{ c }}</span></Transition>
      </span>
    </span>
  </span>
</template>

<style scoped>
.roll-digits {
  display: inline-flex;
}
.roll-slot {
  display: inline-grid;
}
.roll-char {
  grid-area: 1 / 1;
  white-space: pre;
}
.roll-enter-active {
  transition:
    opacity 0.45s cubic-bezier(0.2, 0.8, 0.2, 1),
    transform 0.45s cubic-bezier(0.2, 0.8, 0.2, 1),
    filter 0.45s;
}
.roll-leave-active {
  transition:
    opacity 0.2s ease,
    transform 0.2s ease,
    filter 0.2s;
}
.roll-enter-from {
  opacity: 0;
  transform: translateY(calc(var(--dir) * 0.34em));
  filter: blur(3px);
}
.roll-leave-to {
  opacity: 0;
  transform: translateY(calc(var(--dir) * -0.34em));
  filter: blur(2px);
}
@media (prefers-reduced-motion: reduce) {
  .roll-enter-active,
  .roll-leave-active {
    transition: opacity 0.12s;
  }
  .roll-enter-from,
  .roll-leave-to {
    transform: none;
    filter: none;
  }
}
</style>
