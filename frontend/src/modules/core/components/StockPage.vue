<script setup lang="ts">
import { computed } from 'vue'
import { ExternalLink } from '@lucide/vue'
import NoticeBanner from '@/components/erp/NoticeBanner.vue'
import PageHeader from '@/components/erp/PageHeader.vue'
import type { StockSource } from '../stock'

/** The frame of the Stock screens (I2): title, "Open in WMS", and that the figures are live from the WMS, read only. */
const props = defineProps<{ title: string; subtitle: string; source?: StockSource | null; failed?: boolean }>()

const updated = computed(() => {
  if (!props.source?.asOf) return ''
  const minutes = Math.floor((Date.now() - new Date(props.source.asOf).getTime()) / 60_000)
  if (minutes < 1) return 'updated just now'
  if (minutes < 60) return `updated ${minutes} minute${minutes === 1 ? '' : 's'} ago`
  const hours = Math.floor(minutes / 60)
  return `updated ${hours} hour${hours === 1 ? '' : 's'} ago`
})
</script>

<template>
  <section class="flex min-w-0 flex-col gap-3.5">
    <PageHeader :title="title" :subtitle="subtitle">
      <template #actions>
        <slot name="actions" />
        <a v-if="source?.webUrl" :href="source.webUrl" target="_blank" rel="noopener" class="erp-btn erp-btn-secondary"><ExternalLink :size="14" aria-hidden="true" />Open in WMS</a>
      </template>
    </PageHeader>

    <NoticeBanner v-if="failed" kind="warning">The warehouse system (WMS) cannot be reached right now. Try again in a moment.</NoticeBanner>
    <NoticeBanner v-else-if="source?.stale" kind="warning">The WMS cannot be reached right now. These are the last figures it gave, {{ updated }}.</NoticeBanner>
    <NoticeBanner v-else kind="info">
      <span class="flex items-center justify-between gap-4">
        <span>Live from the warehouse system (WMS), read only. One RFID tag is one unit. Stock is changed in the WMS, never here.</span>
        <span v-if="updated" class="text-xs whitespace-nowrap">From WMS · {{ updated }}</span>
      </span>
    </NoticeBanner>

    <slot />
  </section>
</template>
