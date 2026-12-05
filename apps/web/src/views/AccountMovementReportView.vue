<template>
 <section class="account-movement-page" aria-labelledby="movement-title">
  <header class="report-header"><div><h1 id="movement-title">Account Movement Report</h1><p>Pergerakan dana Physical Account berdasarkan tanggal posting.</p></div><div v-if="permitted" class="report-toolbar"><button type="button" :disabled="state.loading || catalog.loading" @click="refresh">Refresh</button><button type="button" class="report-export-button" :disabled="!exportReady || exportState.status==='preparing' || exportState.forbidden" :aria-busy="exportState.status==='preparing'" title="CSV menggunakan data saat diekspor dan dapat berbeda dari tampilan saat ini." @click="exporter.start()"><Download :size="16" aria-hidden="true" /><span>{{ exportState.status==='preparing' ? 'Preparing CSV...' : 'Export CSV' }}</span></button></div></header>
        <p v-if="permitted && exportState.error" role="alert" class="report-notice report-error report-export-feedback">{{ exportState.error }}</p>
        <p v-else-if="permitted && exportState.status==='complete'" role="status" class="sr-only">Unduhan CSV dimulai.</p>
  <p v-if="!permitted" role="alert" class="report-notice">Account Movement Report hanya tersedia untuk ADMIN dan FINANCE.</p>
  <template v-else>
   <section class="report-panel report-filters" aria-label="Filter laporan">
    <div class="filter-account"><AppSelect v-model="accountId" label="Physical Account" placeholder="Pilih Physical Account" :options="accountOptions" :disabled="catalog.loading && !catalog.items.length" /></div>
    <div class="filter-period"><p class="filter-label" aria-hidden="true">Bulan laporan (WIB)</p><AppMonthPicker v-model="month" label="Bulan laporan (WIB)" /></div>
    <div v-if="catalog.loading || catalog.error || catalog.hasNext || !catalog.items.length" class="catalog-feedback">
     <p v-if="catalog.loading" role="status">Memuat daftar akun...</p>
     <div v-if="catalog.error" role="alert" class="report-error">{{ catalog.error }} <button type="button" :disabled="catalog.loading" @click="catalogReader.load(true)">Coba lagi daftar akun</button></div>
     <p v-if="!catalog.loading && !catalog.error && !catalog.items.length" role="status">Belum ada Physical Account.</p>
     <button v-if="catalog.hasNext" type="button" :disabled="catalog.loading" @click="catalogReader.load()">Muat akun berikutnya</button>
    </div>
   </section>
   <p v-if="!accountId" role="status" class="report-notice">Pilih Physical Account untuk melihat pergerakan dana.</p>
   <p v-if="state.loading" role="status" class="report-notice">Memuat laporan pergerakan...</p>
   <div v-if="state.error" role="alert" class="report-notice report-error">{{ state.error }} <button type="button" :disabled="state.loading" @click="refresh">Coba lagi</button></div>
   <template v-if="state.data">
    <section class="report-account" aria-label="Identitas akun"><strong>{{ state.data.account.code }} — {{ state.data.account.name }}</strong><span>{{ state.data.account.type }}</span><span class="status-badge" :class="state.data.account.status === 'ACTIVE' ? 'status-active' : 'status-inactive'">{{ state.data.account.status }}</span><p>Metadata akun terkini, bukan metadata historis.</p></section>
    <p class="report-meta">Periode {{ state.data.month }} · Asia/Jakarta (WIB) · POSTED · basis postedAt.<br>Mulai inklusif: {{ formatWibDateTime(state.data.periodStart) }} · Akhir eksklusif: {{ formatWibDateTime(state.data.periodEndExclusive) }}.<br>Cutoff eksklusif: {{ formatWibDateTime(state.data.cutoffExclusive) }} · Observasi snapshot: {{ formatWibDateTime(state.data.snapshotAt) }}. Transaksi yang terlambat commit dapat muncul pada request berikutnya.</p>
    <div class="report-kpis"><article v-for="card in cards" :key="card.label" class="report-panel"><h2>{{ card.label }}</h2><strong>{{ formatRupiah(card.amount) }}</strong><p>{{ card.context ?? (card.internal ? 'Book Transfer internal' : 'Pergerakan eksternal') }}<span v-if="card.count !== undefined"> · {{ card.count }} transaksi</span></p></article></div>
    <p class="report-meta">Net Account Movement adalah perubahan dana akun pada periode, bukan saldo terkini atau laba. {{ state.data.totals.transactionCount }} transaksi dalam seluruh periode laporan.</p>
    <p v-if="state.data?.totals.ordinaryCashOut" class="report-meta">Ordinary Cash Out {{ formatRupiah(state.data.totals.ordinaryCashOut.amount) }} · Replacement Debits {{ formatRupiah(state.data.totals.replacementDebits.amount) }} · Gross Cash Out {{ formatRupiah(state.data.totals.grossCashOut.amount) }} · Reversal Credits {{ formatRupiah(state.data.totals.reversalCredits.amount) }} · Net Cash Out {{ formatRupiah(state.data.totals.netCashOut) }}. Kredit reversal adalah penyesuaian Cash Out, bukan Cash In.</p>
    <p v-if="state.data?.totals.ordinaryCashIn" class="report-meta">Ordinary Cash In {{ formatRupiah(state.data.totals.ordinaryCashIn.amount) }} · Replacement {{ formatRupiah(state.data.totals.replacementCredits.amount) }} · Reversal {{ formatRupiah(state.data.totals.reversalDebits.amount) }} · Net Cash In {{ formatRupiah(state.data.totals.netCashIn) }}. Reversal bukan Cash Out.</p>
                <section class="report-panel" aria-labelledby="movement-table-title"><h2 id="movement-table-title">Movement History</h2>
     <p v-if="!state.data.rows.length" role="status" class="report-empty">Tidak ada pergerakan pada halaman ini untuk akun dan periode yang dipilih.</p>
     <div v-else class="report-table-scroll" role="region" aria-label="Pergerakan Physical Account" tabindex="0"><table><caption class="sr-only">Ledger per transaksi; balance before/after bukan saldo awal/akhir bulan</caption><thead><tr><th scope="col">Posting (WIB)</th><th scope="col">Transaction</th><th scope="col">Type</th><th scope="col">Direction</th><th scope="col" class="amount">Amount</th><th scope="col" class="amount">Balance Before</th><th scope="col" class="amount">Balance After</th></tr></thead><tbody><tr v-for="row in state.data.rows" :key="row.transactionId"><td>{{ formatWibDateTime(row.postedAt) }}</td><th scope="row" class="transaction-number"><RouterLink :to="{name:'financial-transaction-detail',params:{id:row.transactionId}}" :title="row.transactionNo" :aria-label="row.transactionNo">{{ compactTransactionNo(row.transactionNo) }}</RouterLink></th><td class="movement-type">{{ row.correctionTransactionId ? (row.type==='CASH_OUT'?'Replacement Cash Out':'Replacement Cash In') : transactionTypeLabel(row.type) }}</td><td><span class="status-badge" :class="row.direction === 'IN' ? 'status-active' : 'status-out'">{{ row.direction }}</span></td><td class="amount">{{ formatRupiah(row.amount) }}</td><td class="amount">{{ formatRupiah(row.balanceBefore) }}</td><td class="amount">{{ formatRupiah(row.balanceAfter) }}</td></tr></tbody></table></div>
     <p class="report-meta">Balance Before/After adalah konteks ledger transaksi, bukan saldo awal/akhir bulan.</p>
     <nav class="report-pagination" aria-label="Navigasi halaman laporan"><span>Halaman {{ state.page }}</span><div><button type="button" :disabled="state.loading || state.page <= 1" @click="workspace.previous()">Previous</button><button type="button" :disabled="state.loading || !state.data.pagination.hasMore" @click="workspace.next()">Next</button></div></nav>
    </section>
   </template>
   <p class="report-meta">Setiap request memakai snapshot tersendiri, termasuk antarhalaman. Snapshot bukan reservasi atau token lintas request. Backend memeriksa riwayat ledger akun; acceptance index dan beban produksi masih diperlukan.</p>
  </template>
 </section>
</template>
<script setup>
import {computed,reactive,ref,watch,onMounted,onUnmounted} from 'vue';
import {useRouter,RouterLink} from 'vue-router';
import {Download} from 'lucide-vue-next';
import {initialReportExportState,createReportExportWorkspace,validReportExportFilters} from '../services/report-export.js';
import {useAuthStore} from '../stores/auth.js';
import AppSelect from '../components/ui/AppSelect.vue';
import AppMonthPicker from '../components/ui/AppMonthPicker.vue';
import {currentWibMonth} from '../services/dashboard.js';
import {canReadAccountMovements,initialAccountMovementState,createAccountMovementWorkspace,initialMovementCatalogState,createMovementCatalog} from '../services/account-movement-report.js';
import {formatRupiah} from '../utils/money.js';
import {formatWibDateTime} from '../utils/transaction-history.js';
const auth=useAuthStore(),router=useRouter(),accountId=ref(''),selectedAccount=ref(null),month=ref(currentWibMonth()),state=reactive(initialAccountMovementState()),catalog=reactive(initialMovementCatalogState());
const permitted=computed(()=>canReadAccountMovements(auth)),workspace=createAccountMovementWorkspace({auth,router,state}),catalogReader=createMovementCatalog({auth,router,state:catalog});
const accountOptions=computed(()=>{
 const items=[...catalog.items];
 if(selectedAccount.value?.id===accountId.value&&!items.some(a=>a.id===accountId.value))items.push(selectedAccount.value);
 return items.map(a=>({value:a.id,label:`${a.code} — ${a.name} (${a.status})`}));
});
const exportState=reactive(initialReportExportState());
const exportFilters=computed(()=>({accountId:accountId.value,month:month.value}));
const exportReady=computed(()=>permitted.value && !!state.data && !state.loading && !state.error && !catalog.loading && !catalog.error && state.data.account.accountId===accountId.value && state.data.month===month.value && validReportExportFilters('account-movements',exportFilters.value));
const exporter=createReportExportWorkspace({auth,router,state:exportState,report:'account-movements',filters:()=>exportFilters.value,available:()=>exportReady.value});
watch(()=>[JSON.stringify(exportFilters.value),exportReady.value,auth.sessionEpoch,auth.isAuthenticated,auth.user?.id,auth.user?.role],()=>exporter.cancel(),{flush:'sync'});
onUnmounted(()=>exporter.dispose());
watch(accountId,value=>{selectedAccount.value=catalog.items.find(a=>a.id===value)??null;});
const transactionTypeLabels=Object.freeze({CASH_IN:'Cash In',CASH_IN_REVERSAL:'Cash In Reversal',CASH_OUT:'Cash Out',CASH_OUT_REVERSAL:'Cash Out Reversal',BOOK_TRANSFER:'Book Transfer'});
const transactionTypeLabel=type=>Object.hasOwn(transactionTypeLabels,type)?transactionTypeLabels[type]:'Unknown transaction type';
const compactTransactionNo=value=>value.length>32?`${value.slice(0,18)}…${value.slice(-8)}`:value;
const refreshReport=()=>workspace.refresh({accountId:accountId.value,month:month.value});
const refresh=async()=>{
 if(state.loading || catalog.loading)return;
 await Promise.all([refreshReport(),catalogReader.load(true)]);
};
const cards=computed(()=>{if(!state.data)return [];const t=state.data.totals;return [{label:'Gross Cash In',...t.externalCashIn},{label:'Net Cash Out',amount:t.netCashOut??t.externalCashOut.amount},{label:'Net External Movement',amount:t.netExternalMovement},{label:'Transfer In',...t.transferIn,internal:true},{label:'Transfer Out',...t.transferOut,internal:true},{label:'Net Account Movement',amount:t.netAccountMovement,context:'Eksternal + transfer internal'}];});
watch([accountId,month],refreshReport);
watch(()=>[auth.sessionEpoch,auth.isAuthenticated,auth.user?.id,auth.user?.role],()=>{workspace.reset();catalogReader.reset();accountId.value='';void catalogReader.load(true);},{flush:'sync'});
onMounted(()=>catalogReader.load(true));onUnmounted(()=>{workspace.dispose();catalogReader.dispose();});
</script>
<style scoped>
.account-movement-page {max-width:1100px;margin-inline:auto;min-width:0;display:grid;gap:16px;color:var(--color-text-primary);--app-select-radius:5px;--app-select-menu-shadow:0 2px 6px #0f172a12;--app-select-option-padding:8px;}
.report-header {display:flex;align-items:start;justify-content:space-between;gap:16px;flex-wrap:wrap;} h1 {font-size:24px;font-weight:600;} h2 {font-size:15px;font-weight:600;} p {font-size:13px;line-height:1.6;color:var(--color-text-secondary);}
button {height:40px;padding:0 14px;border:1px solid var(--color-control-border);border-radius:5px;background:white;font-size:13px;} button:focus-visible {border:2px solid var(--color-primary);padding-inline:13px;outline:none;box-shadow:none;} button:disabled {opacity:.5;cursor:not-allowed;}
.report-filters :deep(.app-select-trigger) {height:40px;border-radius:5px;box-shadow:none;outline:none;}.report-filters :deep(.app-select-trigger:focus-visible) {border:2px solid var(--color-primary);padding-inline:11px;box-shadow:none;outline:none;}
.report-panel {min-width:0;border:1px solid var(--color-border);border-radius:8px;background:white;padding:20px;}.report-filters {display:grid;grid-template-columns:minmax(0,1fr) 220px;gap:12px 16px;align-items:start;padding:16px;}
.filter-account{width:100%;max-width:520px;min-width:0;}.filter-period{width:220px;max-width:100%;justify-self:end;}
.report-kpis {display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;}.report-kpis h2 {font-size:13px;font-weight:500;color:var(--color-text-secondary);}.report-kpis strong {display:block;margin-top:8px;font-size:24px;font-weight:600;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;}
.report-meta {font-size:12px;color:var(--color-text-muted);}.report-notice {padding:12px;border:1px solid var(--color-border);border-radius:5px;background:var(--color-surface-muted);}.report-error {color:var(--color-danger);background:#fef2f2;}.report-empty {padding-block:20px;}
.report-table-scroll {overflow-x:auto;margin-top:12px;}.report-table-scroll:focus-visible {outline:2px solid var(--color-primary);outline-offset:2px;}table {width:100%;border-collapse:collapse;font-size:13px;}th,td {padding:10px 12px;border-bottom:1px solid var(--color-border);text-align:left;}thead {background:var(--color-canvas);}tbody th {font-weight:500;overflow-wrap:anywhere;}.account-name {overflow-wrap:anywhere;max-width:360px;}.amount {text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;}.status-badge {display:inline-block;border-radius:4px;padding:3px 6px;font-size:11px;font-weight:600;}.status-active {color:#166534;background:#f0fdf4;}.status-inactive {color:#475569;background:#f1f5f9;}
.report-pagination {display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:16px;font-size:13px;}.report-pagination div {display:flex;gap:8px;}
@media(max-width:767px){.report-kpis{grid-template-columns:repeat(2,minmax(0,1fr));}.report-filters{grid-template-columns:1fr;}.filter-period{justify-self:start;}.report-panel{padding:16px;}.report-kpis strong{font-size:20px;}}
.filter-label,.report-filters :deep(.app-select-label){font-size:12px;line-height:16px;font-weight:500;color:#475569;margin:0 0 8px;}.catalog-feedback{grid-column:1 / -1;display:flex;gap:8px;flex-wrap:wrap;align-items:center;}.catalog-feedback button{height:36px;font-size:12px;}.report-account{display:flex;gap:8px;flex-wrap:wrap;align-items:center;font-size:13px;}.report-account p{width:100%;}.transaction-number{max-width:220px;white-space:nowrap;}.transaction-number a{display:block;width:clamp(120px,18vw,220px);max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--color-primary);}.movement-type{white-space:nowrap;}.transaction-number a:focus-visible{outline:2px solid var(--color-primary);outline-offset:2px;}.status-out{background:#fff7ed;color:#9a3412;}.report-filters :deep(.month-trigger){width:100%;border-radius:5px;}.report-filters :deep(.month-trigger:focus-visible){border:2px solid var(--color-primary);padding-inline:11px;outline:none;box-shadow:none;}

.report-toolbar {display:flex;align-items:center;gap:8px;flex-wrap:wrap;}
.report-export-button {display:inline-flex;align-items:center;justify-content:center;gap:8px;min-width:160px;white-space:nowrap;}
.report-export-button :deep(svg) {width:16px;height:16px;flex:none;}
</style>
