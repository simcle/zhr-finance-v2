<template>
 <section class="allocation-report-page" aria-labelledby="allocation-report-title">
  <header class="report-header"><div><h1 id="allocation-report-title">Allocation Balance Report</h1><p>Posisi saldo terkini berdasarkan struktur Allocation.</p></div><div v-if="permitted" class="report-toolbar"><button type="button" :disabled="state.loading" @click="workspace.refresh()">Refresh</button><button type="button" class="report-export-button" :disabled="!exportReady || exportState.status==='preparing' || exportState.forbidden" :aria-busy="exportState.status==='preparing'" title="CSV menggunakan data saat diekspor dan dapat berbeda dari tampilan saat ini." @click="exporter.start()"><Download :size="16" aria-hidden="true" /><span>{{ exportState.status==='preparing' ? 'Preparing CSV...' : 'Export CSV' }}</span></button></div></header>
        <p v-if="permitted && exportState.error" role="alert" class="report-notice report-error report-export-feedback">{{ exportState.error }}</p>
        <p v-else-if="permitted && exportState.status==='complete'" role="status" class="sr-only">Unduhan CSV dimulai.</p>
  <p v-if="!permitted" role="alert" class="report-notice">Allocation Balance Report hanya tersedia untuk ADMIN dan FINANCE.</p>
  <template v-else>
   <section class="report-panel report-filter" aria-label="Scope laporan"><AppSelect :model-value="state.selection" label="Allocation Scope" :options="scopeOptions" @update:model-value="workspace.select($event)" /></section>
   <p v-if="state.loading" role="status" class="report-notice">Memuat laporan Allocation...</p>
   <p v-if="state.notice" role="status" class="report-notice">{{ state.notice }}</p>
   <div v-if="state.error" role="alert" class="report-notice report-error">{{ state.error }} <button type="button" :disabled="state.loading" @click="workspace.refresh()">Coba lagi</button></div>
   <template v-if="state.data">
    <p class="report-meta">Saldo terkini · Snapshot: {{ formatWibDateTime(state.data.snapshotAt) }} · Hierarchy revision {{ state.data.hierarchyRevision }} (global).<br>{{ state.data.scope.kind === 'ALL' ? 'Seluruh Allocation' : 'Subtree terpilih' }} · Total dan jumlah node mengikuti scope laporan. Snapshot bukan referensi historis permanen; request terpisah dapat melihat data berbeda.</p>
    <div class="report-kpis"><article v-for="card in cards" :key="card.label" class="report-panel"><h2>{{ card.label }}</h2><strong>{{ card.value }}</strong></article></div>
    <section class="report-panel" aria-labelledby="allocation-tree-title">
     <h2 id="allocation-tree-title">Current Allocation Hierarchy</h2>
     <p class="report-meta">LEAF memiliki saldo mandiri. GROUP adalah rollup descendant LEAF, bukan dana tambahan. Total tidak menjumlahkan GROUP dengan LEAF atau Physical Account.</p>
     <p v-if="!state.data.nodes.length" role="status" class="report-empty">Tidak ada Allocation pada scope laporan ini.</p>
     <div v-else class="report-table-scroll" role="region" aria-label="Hierarchy saldo Allocation" tabindex="0"><table><caption class="sr-only">Hierarchy current balance; GROUP menampilkan rollup backend</caption><thead><tr><th scope="col">Allocation</th><th scope="col">Kind</th><th scope="col">Status</th><th scope="col" class="amount">Balance / Rollup</th></tr></thead><tbody>
      <tr v-for="node in visibleNodes" :key="node.allocationId" :data-kind="node.nodeKind" :data-depth="node.depth">
       <th scope="row"><div class="node-label" :style="{paddingLeft:Math.min(node.depth,12)*16+'px'}"><button v-if="node.nodeKind === 'GROUP'" type="button" class="tree-toggle" :aria-expanded="!collapsed.has(node.allocationId)" :aria-label="(collapsed.has(node.allocationId)?'Expand ':'Collapse ')+node.name" @click="toggle(node.allocationId)"><span aria-hidden="true">{{ collapsed.has(node.allocationId) ? '▸' : '▾' }}</span></button><span v-else class="leaf-mark" aria-hidden="true">•</span><span class="node-name">{{ node.name }}<small v-if="node.depth > 12">Level {{ node.depth }}</small></span></div></th>
       <td><span class="kind-badge">{{ node.nodeKind }}</span></td><td><span class="status-badge" :class="node.status === 'ACTIVE' ? 'status-active' : 'status-inactive'">{{ node.status }}</span></td><td class="amount">{{ formatRupiah(node.balance) }}</td>
      </tr>
     </tbody></table></div>
    </section>
   </template>
  </template>
 </section>
</template>
<script setup>
import {computed,reactive,ref,watch,onMounted,onUnmounted} from 'vue';
import {useRouter} from 'vue-router';
import {Download} from 'lucide-vue-next';
import {initialReportExportState,createReportExportWorkspace,validReportExportFilters} from '../services/report-export.js';
import {useAuthStore} from '../stores/auth.js';
import AppSelect from '../components/ui/AppSelect.vue';
import {canReadAllocationReport,initialAllocationReportState,createAllocationReportWorkspace,allocationDisplayRows} from '../services/allocation-balance-report.js';
import {formatRupiah} from '../utils/money.js';
import {formatWibDateTime} from '../utils/transaction-history.js';
const auth=useAuthStore(),router=useRouter(),state=reactive(initialAllocationReportState()),collapsed=ref(new Set());
const permitted=computed(()=>canReadAllocationReport(auth)),workspace=createAllocationReportWorkspace({auth,router,state});
const scopeOptions=computed(()=>[{value:'',label:'All Allocations'},...allocationDisplayRows(state.catalog).map(n=>({value:n.allocationId,label:`${'— '.repeat(Math.min(n.depth,6))}${n.name} · ${n.nodeKind} · ${n.status}`}))]);
const cards=computed(()=>state.data?[{label:'Total Allocation Balance',value:formatRupiah(state.data.totalLeafBalance)},{label:'Total GROUP',value:state.data.groupCount},{label:'Total LEAF',value:state.data.leafCount},{label:'Hierarchy Revision',value:state.data.hierarchyRevision}]:[]);
const visibleNodes=computed(()=>allocationDisplayRows(state.data?.nodes??[],collapsed.value).filter(n=>!n.hidden));
const toggle=id=>{const next=new Set(collapsed.value);if(next.has(id))next.delete(id);else next.add(id);collapsed.value=next;};
const exportState=reactive(initialReportExportState());
const exportFilters=computed(()=>({rootAllocationId:state.selection}));
const exportReady=computed(()=>permitted.value && !!state.data && !state.loading && !state.error && state.data.scope.rootAllocationId===(state.selection||null) && validReportExportFilters('allocations',exportFilters.value));
const exporter=createReportExportWorkspace({auth,router,state:exportState,report:'allocations',filters:()=>exportFilters.value,available:()=>exportReady.value});
watch(()=>[JSON.stringify(exportFilters.value),exportReady.value,auth.sessionEpoch,auth.isAuthenticated,auth.user?.id,auth.user?.role],()=>exporter.cancel(),{flush:'sync'});
onUnmounted(()=>exporter.dispose());
watch(()=>state.data,()=>{collapsed.value=new Set();});
watch(()=>[auth.sessionEpoch,auth.isAuthenticated,auth.user?.id,auth.user?.role],()=>{workspace.reset();void workspace.refresh();},{flush:'sync'});
onMounted(workspace.refresh);onUnmounted(workspace.dispose);
</script>
<style scoped>
.allocation-report-page {max-width:1100px;margin-inline:auto;min-width:0;display:grid;gap:16px;color:var(--color-text-primary);--app-select-radius:5px;--app-select-menu-shadow:0 2px 6px #0f172a12;--app-select-option-padding:8px;}
.report-header {display:flex;align-items:start;justify-content:space-between;gap:16px;flex-wrap:wrap;} h1 {font-size:24px;font-weight:600;} h2 {font-size:15px;font-weight:600;} p {font-size:13px;line-height:1.6;color:var(--color-text-secondary);}
button {height:40px;padding:0 14px;border:1px solid var(--color-control-border);border-radius:5px;background:white;font-size:13px;} button:focus-visible {border:2px solid var(--color-primary);padding-inline:13px;outline:none;box-shadow:none;} button:disabled {opacity:.5;cursor:not-allowed;}
.report-filter :deep(.app-select-trigger) {height:40px;border-radius:5px;box-shadow:none;outline:none;}.report-filter :deep(.app-select-trigger:focus-visible) {border:2px solid var(--color-primary);padding-inline:11px;box-shadow:none;outline:none;}
.report-panel {min-width:0;border:1px solid var(--color-border);border-radius:8px;background:white;padding:20px;}.report-filter {display:grid;grid-template-columns:repeat(2,minmax(0,260px));gap:16px;}
.report-kpis {display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;}.report-kpis h2 {font-size:13px;font-weight:500;color:var(--color-text-secondary);}.report-kpis strong {display:block;margin-top:8px;font-size:24px;font-weight:600;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;}
.report-meta {font-size:12px;color:var(--color-text-muted);}.report-notice {padding:12px;border:1px solid var(--color-border);border-radius:5px;background:var(--color-surface-muted);}.report-error {color:var(--color-danger);background:#fef2f2;}.report-empty {padding-block:20px;}
.report-table-scroll {overflow-x:auto;margin-top:12px;}.report-table-scroll:focus-visible {outline:2px solid var(--color-primary);outline-offset:2px;}table {width:100%;border-collapse:collapse;font-size:13px;}th,td {padding:10px 12px;border-bottom:1px solid var(--color-border);text-align:left;}thead {background:var(--color-canvas);}tbody th {font-weight:500;overflow-wrap:anywhere;}.account-name {overflow-wrap:anywhere;max-width:360px;}.amount {text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;}.status-badge {display:inline-block;border-radius:4px;padding:3px 6px;font-size:11px;font-weight:600;}.status-active {color:#166534;background:#f0fdf4;}.status-inactive {color:#475569;background:#f1f5f9;}
.report-pagination {display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:16px;font-size:13px;}.report-pagination div {display:flex;gap:8px;}
@media(max-width:767px){.report-kpis{grid-template-columns:repeat(2,minmax(0,1fr));}.report-filter{grid-template-columns:1fr;}.report-panel{padding:16px;}.report-kpis strong{font-size:20px;}}
.report-filter{display:block;}.report-filter :deep(.app-select){max-width:600px;}.node-label{display:flex;gap:8px;align-items:center;min-width:0;}.node-name{overflow-wrap:anywhere;}.node-name small{display:block;color:var(--color-text-muted);font-weight:400;}.tree-toggle{height:28px;width:28px;flex:0 0 28px;padding:0;}.tree-toggle:focus-visible{padding:0;}.leaf-mark{width:28px;flex:0 0 28px;text-align:center;color:#94a3b8;}.kind-badge{font-size:11px;color:#64748b;}tr[data-kind="GROUP"]{background:#f8fafc;}tr[data-kind="GROUP"] .node-name{font-weight:600;}tbody th{width:65%;}

.report-toolbar {display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.report-export-button {display:inline-flex;align-items:center;justify-content:center;gap:8px;min-width:160px;white-space:nowrap;}
.report-export-button :deep(svg) {width:16px;height:16px;flex:none;}
</style>
