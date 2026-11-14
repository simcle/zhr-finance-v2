<template>
    <div class="space-y-3">
        <div class="text-sm"><strong>{{ policy.name }}</strong> · Policy version {{ policy.version }}
            <span class="block text-xs text-slate-500">Dibuat {{ formatSettingsWib(policy.createdAt) }}</span>
        </div>
        <p class="text-xs text-slate-500">Persentase berlaku per kelompok saudara pada masing-masing level, bukan total seluruh level.</p>
        <ul class="space-y-2" aria-label="Policy snapshot entries">
            <li v-for="entry in policy.rows" :key="entry.allocationId" class="overflow-x-auto rounded-sm border border-slate-200 p-3 text-sm">
                <div :style="{ paddingLeft: `${Math.min(entry.depth, 12) * 16}px` }" class="min-w-0 border-l-2 border-slate-200 pl-2">
                    <div class="flex flex-wrap justify-between gap-2"><span>{{ entry.depth ? '↳ ' : '' }}{{ entry.name }} <span class="text-xs text-slate-500">{{ entry.nodeKind }} · Level {{ entry.depth }}</span></span>
                        <strong>{{ formatBasisPoints(entry.basisPoints) }} <span class="font-normal text-slate-500">({{ entry.basisPoints }} bps)</span></strong></div>
                    <div class="break-all text-xs text-slate-500">ID: {{ entry.allocationId }}</div>
                    <div class="break-all text-xs text-slate-500">Parent: {{ entry.parentId ?? 'ROOT' }}</div>
                </div>
            </li>
        </ul>
    </div>
</template>

<script setup>
import { formatBasisPoints, formatSettingsWib } from '../../utils/allocation-settings-format.js';
defineProps({ policy: { type: Object, required: true } });
</script>
