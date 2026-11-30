<template>
    <section class="account-balance-page" aria-labelledby="account-balance-title">
        <header class="report-header"><div><h1 id="account-balance-title">Account Balance Report</h1><p>Posisi saldo terkini seluruh Physical Account.</p></div><div v-if="permitted" class="report-toolbar"><button type="button" :disabled="state.loading" @click="refresh">Refresh</button><button type="button" class="report-export-button" :disabled="!exportReady || exportState.status==='preparing' || exportState.forbidden" :aria-busy="exportState.status==='preparing'" title="CSV menggunakan data saat diekspor dan dapat berbeda dari tampilan saat ini." @click="exporter.start()"><Download :size="16" aria-hidden="true" /><span>{{ exportState.status==='preparing' ? 'Preparing CSV...' : 'Export CSV' }}</span></button></div></header>
        <p v-if="permitted && exportState.error" role="alert" class="report-notice report-error report-export-feedback">{{ exportState.error }}</p>
        <p v-else-if="permitted && exportState.status==='complete'" role="status" class="sr-only">Unduhan CSV dimulai.</p>
        <p v-if="!permitted" role="alert" class="report-notice">Account Balance Report hanya tersedia untuk ADMIN dan FINANCE.</p>
        <template v-else>
            <section class="report-panel report-filters" aria-label="Filter laporan">
                <AppSelect v-model="type" label="Account Type" :options="typeOptions" />
                <AppSelect v-model="status" label="Account Status" :options="statusOptions" />
            </section>
            <p class="report-meta">Saldo terkini, bukan saldo historis. Setiap halaman menggunakan snapshot tersendiri; saldo dapat berubah antarhalaman.</p>
            <p v-if="state.loading" role="status" class="report-notice">Memuat laporan saldo...</p>
            <div v-if="state.error" role="alert" class="report-notice report-error">{{ state.error }} <button type="button" :disabled="state.loading" @click="refresh">Coba lagi</button></div>
            <template v-if="state.data">
                <p class="report-meta">Snapshot: {{ formatWibDateTime(state.data.snapshotAt) }}. Waktu observasi laporan, bukan token snapshot lintas halaman.</p>
                <div class="report-kpis"><article v-for="card in cards" :key="card.label" class="report-panel"><h2>{{ card.label }}</h2><strong>{{ card.value }}</strong></article></div>
                <section class="report-panel" aria-labelledby="account-table-title"><h2 id="account-table-title">Physical Account Balances</h2>
                    <p v-if="!state.data.rows.length" role="status" class="report-empty">Tidak ada akun pada halaman ini untuk filter yang dipilih.</p>
                    <div v-else class="report-table-scroll" role="region" aria-label="Saldo Physical Account" tabindex="0"><table><caption class="sr-only">Saldo terkini sesuai urutan API, termasuk akun nonaktif</caption><thead><tr><th scope="col">Account Code</th><th scope="col">Account Name</th><th scope="col">Type</th><th scope="col">Status</th><th scope="col" class="amount">Current Balance</th></tr></thead><tbody><tr v-for="row in state.data.rows" :key="row.accountId"><th scope="row">{{ row.code }}</th><td class="account-name">{{ row.name }}</td><td>{{ row.type }}</td><td><span class="status-badge" :class="row.status === 'ACTIVE' ? 'status-active' : 'status-inactive'">{{ row.status }}</span></td><td class="amount">{{ formatRupiah(row.balance) }}</td></tr></tbody></table></div>
                    <nav class="report-pagination" aria-label="Navigasi halaman laporan"><span>Halaman {{ state.page }}</span><div><button type="button" :disabled="state.loading || state.page <= 1" @click="workspace.previous()">Previous</button><button type="button" :disabled="state.loading || !state.data.pagination.hasMore" @click="workspace.next()">Next</button></div></nav>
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
import {canReadAccountBalances,initialAccountBalanceState,createAccountBalanceWorkspace} from '../services/account-balance-report.js';
import {formatRupiah} from '../utils/money.js';
import {formatWibDateTime} from '../utils/transaction-history.js';
const auth=useAuthStore(),router=useRouter(),type=ref(''),status=ref(''),state=reactive(initialAccountBalanceState());
const permitted=computed(()=>canReadAccountBalances(auth));
const workspace=createAccountBalanceWorkspace({auth,router,state});
const typeOptions=[{value:'',label:'All Types'},...['BANK','CASH','MARKETPLACE'].map(value=>({value,label:value}))];
const statusOptions=[{value:'',label:'All Statuses'},...['ACTIVE','INACTIVE'].map(value=>({value,label:value}))];
const refresh=()=>workspace.refresh({type:type.value,status:status.value});
const cards=computed(()=>state.data?[{label:'Total Balance',value:formatRupiah(state.data.totalBalance)},{label:'Total Accounts',value:state.data.accountCount},{label:'Active Accounts',value:state.data.activeAccountCount},{label:'Inactive Accounts',value:state.data.inactiveAccountCount}]:[]);
const exportState=reactive(initialReportExportState());
const exportFilters=computed(()=>({type:type.value,status:status.value}));
const exportReady=computed(()=>permitted.value && !!state.data && !state.loading && !state.error && state.data.appliedFilters.type===(type.value||null) && state.data.appliedFilters.status===(status.value||null) && validReportExportFilters('account-balances',exportFilters.value));
const exporter=createReportExportWorkspace({auth,router,state:exportState,report:'account-balances',filters:()=>exportFilters.value,available:()=>exportReady.value});
watch(()=>[JSON.stringify(exportFilters.value),exportReady.value,auth.sessionEpoch,auth.isAuthenticated,auth.user?.id,auth.user?.role],()=>exporter.cancel(),{flush:'sync'});
onUnmounted(()=>exporter.dispose());
watch([type,status],refresh);
watch(()=>[auth.sessionEpoch,auth.isAuthenticated,auth.user?.id,auth.user?.role],()=>{workspace.reset();void refresh();},{flush:'sync'});
onMounted(refresh);onUnmounted(workspace.dispose);
</script>
<style scoped>
.account-balance-page {max-width:1100px;margin-inline:auto;min-width:0;display:grid;gap:16px;color:var(--color-text-primary);--app-select-radius:5px;--app-select-menu-shadow:0 2px 6px #0f172a12;--app-select-option-padding:8px;}
.report-header {display:flex;align-items:start;justify-content:space-between;gap:16px;flex-wrap:wrap;} h1 {font-size:24px;font-weight:600;} h2 {font-size:15px;font-weight:600;} p {font-size:13px;line-height:1.6;color:var(--color-text-secondary);}
button {height:40px;padding:0 14px;border:1px solid var(--color-control-border);border-radius:5px;background:white;font-size:13px;} button:focus-visible {border:2px solid var(--color-primary);padding-inline:13px;outline:none;box-shadow:none;} button:disabled {opacity:.5;cursor:not-allowed;}
.report-filters :deep(.app-select-trigger) {height:40px;border-radius:5px;box-shadow:none;outline:none;}.report-filters :deep(.app-select-trigger:focus-visible) {border:2px solid var(--color-primary);padding-inline:11px;box-shadow:none;outline:none;}
.report-panel {min-width:0;border:1px solid var(--color-border);border-radius:8px;background:white;padding:20px;}.report-filters {display:grid;grid-template-columns:repeat(2,minmax(0,260px));gap:16px;}
.report-kpis {display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;}.report-kpis h2 {font-size:13px;font-weight:500;color:var(--color-text-secondary);}.report-kpis strong {display:block;margin-top:8px;font-size:24px;font-weight:600;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;}
.report-meta {font-size:12px;color:var(--color-text-muted);}.report-notice {padding:12px;border:1px solid var(--color-border);border-radius:5px;background:var(--color-surface-muted);}.report-error {color:var(--color-danger);background:#fef2f2;}.report-empty {padding-block:20px;}
.report-table-scroll {overflow-x:auto;margin-top:12px;}.report-table-scroll:focus-visible {outline:2px solid var(--color-primary);outline-offset:2px;}table {width:100%;border-collapse:collapse;font-size:13px;}th,td {padding:10px 12px;border-bottom:1px solid var(--color-border);text-align:left;}thead {background:var(--color-canvas);}tbody th {font-weight:500;overflow-wrap:anywhere;}.account-name {overflow-wrap:anywhere;max-width:360px;}.amount {text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;}.status-badge {display:inline-block;border-radius:4px;padding:3px 6px;font-size:11px;font-weight:600;}.status-active {color:#166534;background:#f0fdf4;}.status-inactive {color:#475569;background:#f1f5f9;}
.report-pagination {display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:16px;font-size:13px;}.report-pagination div {display:flex;gap:8px;}
@media(max-width:767px){.report-kpis{grid-template-columns:repeat(2,minmax(0,1fr));}.report-filters{grid-template-columns:1fr;}.report-panel{padding:16px;}.report-kpis strong{font-size:20px;}}

.report-toolbar {display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.report-export-button {display:inline-flex;align-items:center;justify-content:center;gap:8px;min-width:160px;white-space:nowrap;}
.report-export-button :deep(svg) {width:16px;height:16px;flex:none;}
</style>
