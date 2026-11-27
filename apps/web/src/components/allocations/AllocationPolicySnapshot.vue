<template>
    <div class="policy-snapshot space-y-3">
        <header class="policy-summary text-sm">
            <div class="policy-summary-title"><strong>{{ policy.name }}</strong><span>Policy version {{ policy.version }}</span><span v-if="activeState" class="policy-active-badge">ACTIVE</span></div>
            <span class="block text-xs text-slate-500">Dibuat {{ formatSettingsWib(policy.createdAt) }}</span>
            <div v-if="activeState" class="policy-compatibility" :data-state="activeState.state">
                <strong>{{ activeState.state }}</strong>
                <p v-if="activeState.state === 'CURRENT'">Konfigurasi policy sesuai dengan hierarchy revision saat pembacaan.</p>
                <p v-else-if="activeState.state === 'STALE'" role="alert">Policy historis tidak sesuai revision hierarchy saat ini. Cash In dapat diblokir sampai policy yang kompatibel diaktifkan.</p>
                <p>Hierarchy revision (active policy read): {{ activeState.hierarchyRevision }} · Active hierarchy revision: {{ activeState.activeHierarchyRevision ?? '—' }}</p>
            </div>
        </header>
        <p class="text-xs text-slate-500">Persentase berlaku per kelompok saudara pada masing-masing level, bukan total seluruh level.</p>
        <ul class="policy-tree space-y-2" aria-label="Policy snapshot entries">
            <li v-for="entry in policy.rows" :key="entry.allocationId" :data-kind="entry.nodeKind" :data-nested="entry.depth > 0" class="policy-node rounded-sm border border-slate-200 p-3 text-sm">
                <div :style="{ paddingLeft: `${Math.min(entry.depth, 12) * 16}px` }" class="policy-node-content min-w-0 border-l-2 border-slate-200 pl-2">
                    <div class="policy-node-row flex flex-wrap justify-between gap-2">
                        <span class="policy-node-label"><span aria-hidden="true" class="policy-node-icon">{{ entry.nodeKind === 'GROUP' ? '▧' : '•' }}</span><span class="policy-node-name">{{ entry.name }}</span><span class="policy-node-kind text-xs text-slate-500">{{ entry.nodeKind }}</span></span>
                        <strong class="policy-node-share">{{ formatBasisPoints(entry.basisPoints) }} <span class="policy-node-bps font-normal text-slate-500">({{ entry.basisPoints }} bps)</span></strong>
                    </div>
                    <details class="policy-node-details">
                        <summary>Detail node</summary>
                        <div class="policy-node-meta break-all text-xs text-slate-500">
                            <p>ID: {{ entry.allocationId }}</p><p>Parent: {{ entry.parentId ?? 'ROOT' }}</p>
                            <p>{{ entry.nodeKind }} · Level {{ entry.depth }} · Policy version {{ policy.version }}</p>
                        </div>
                    </details>
                </div>
            </li>
        </ul>
        <details class="policy-technical text-xs text-slate-500"><summary>Detail policy</summary><p class="break-all">Policy ID: {{ policy.id }}</p><p>Policy version {{ policy.version }} · Dibuat {{ formatSettingsWib(policy.createdAt) }}</p></details>
    </div>
</template>

<script setup>
import { formatBasisPoints, formatSettingsWib } from '../../utils/allocation-settings-format.js';
defineProps({ policy: { type: Object, required: true }, activeState: { type: Object, default: null } });
</script>

<style scoped>
/* Keep node metadata visible on the existing small-screen presentation. */
@media (max-width: 1023px) {
    .policy-node-details > summary { display: none; }
    .policy-node-details > .policy-node-meta { display: block; }
}
@media (min-width: 1024px) {
    .policy-summary { display: grid; gap: var(--space-2); }
    .policy-summary-title { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3); }
    .policy-summary-title > strong { font-size: var(--section-title-size); overflow-wrap: anywhere; }
    .policy-summary-title > span { font-size: var(--label-size); color: var(--color-text-secondary); }
    .policy-summary-title .policy-active-badge { background: #ecfdf5; color: var(--color-success); border-radius: 4px; padding: 2px 6px; font-weight: 600; }
    .policy-compatibility { display: flex; flex-wrap: wrap; gap: var(--space-1) var(--space-2); color: var(--color-text-secondary); font-size: var(--label-size); }
    .policy-compatibility > p:last-child { flex-basis: 100%; }
    .policy-compatibility[data-state="STALE"] { color: var(--color-warning); }
    .policy-compatibility[data-state="CURRENT"] > strong { color: var(--color-success); }
    .policy-tree { border-top: 1px solid var(--color-border); }
    .policy-tree .policy-node { margin: 0; border: 0; border-bottom: 1px solid #f1f5f9; border-radius: 0; padding: 10px 0; }
    .policy-node-content { border-left: 0; }
    .policy-node-row { flex-wrap: nowrap; align-items: start; gap: var(--space-4); }
    .policy-node-label { display: flex; min-width: 0; align-items: baseline; gap: var(--space-2); }
    .policy-node-icon { flex-shrink: 0; color: var(--color-text-muted); width: 14px; text-align: center; }
    .policy-node[data-nested="true"] .policy-node-icon { position: relative; }
    .policy-node[data-nested="true"] .policy-node-icon::before { content: ''; position: absolute; right: 100%; top: -5px; width: 8px; height: 14px; border-left: 1px solid var(--color-border); border-bottom: 1px solid var(--color-border); }
    .policy-node-name { overflow-wrap: anywhere; min-width: 0; }
    .policy-node[data-kind="GROUP"] .policy-node-name { font-weight: 600; }
    .policy-node-kind { flex-shrink: 0; font-size: 10px; }
    .policy-node-share { flex-shrink: 0; text-align: right; font-variant-numeric: tabular-nums; font-size: var(--body-size); }
    .policy-node-bps { display: block; font-size: 11px; }
    .policy-node-details { margin: var(--space-1) 0 0 22px; font-size: 11px; color: var(--color-text-muted); }
    .policy-node-details > .policy-node-meta { padding-block: var(--space-2); overflow-wrap: anywhere; word-break: normal; line-height: 1.6; user-select: text; }
    .policy-node-details:not([open]) > .policy-node-meta { display: none; }
    .policy-snapshot summary { cursor: pointer; width: fit-content; border-radius: 4px; }
    .policy-snapshot summary:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
    .policy-technical { padding-top: var(--space-1); }
    .policy-technical p { margin-top: var(--space-2); overflow-wrap: anywhere; user-select: text; }
}
</style>
