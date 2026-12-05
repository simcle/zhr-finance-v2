<template>
    <section class="overview" :aria-busy="state.loading">
        <header class="overview-header">
            <div class="min-w-0">
                <h1 class="page-title">Overview</h1>
                <p class="page-description mt-1">Ringkasan keuangan ZHR Leather.</p>
                <p v-if="fullAccess && state.data" class="overview-meta mt-2">Snapshot: {{ formatWibDateTime(state.data.snapshotAt) }}. Saldo saat snapshot, bukan saldo historis bulan terpilih.</p>
            </div>
            <div v-if="auth.isAuthenticated" class="overview-toolbar">
                <div v-if="fullAccess" class="overview-filter"><span>Bulan aktivitas (WIB)</span>
                    <AppMonthPicker v-model="month" label="Bulan aktivitas (WIB)" />
                </div>
                <button type="button" :disabled="state.loading" class="overview-control overview-button" @click="workspace.refresh(month)">Refresh</button>
            </div>
        </header>
        <p v-if="!auth.isAuthenticated" role="alert" class="overview-notice overview-warning">Sesi berakhir. Masuk kembali untuk melanjutkan.</p>
        <template v-else>
            <p v-if="state.loading" role="status" class="overview-notice overview-loading">Memuat Overview...</p>
            <div v-if="state.error" role="alert" class="overview-notice overview-danger">
                {{ state.error }}
                <button type="button" :disabled="state.loading" class="ml-2 font-medium underline disabled:opacity-50" @click="workspace.refresh(month)">Retry</button>
            </div>
            <p v-if="state.stale" role="status" class="overview-notice overview-warning">Data lama: refresh gagal. {{ state.data ? `Aktivitas yang ditampilkan tetap bulan ${state.data.month}.` : 'Riwayat terakhir mungkin belum terbaru.' }}</p>
            <template v-if="fullAccess && state.data">
                <div class="overview-kpis">
                    <div v-for="card in cards" :key="card.title" class="card overview-panel overview-kpi">
                        <p class="overview-kpi-label">{{ card.title }}</p>
                        <p class="overview-kpi-value">{{ formatRupiah(card.amount) }}</p>
                        <p class="overview-meta">{{ card.note }}</p>
                    </div>
                </div>
                <div class="overview-balances">
                    <section class="card overview-panel">
                        <h2 class="section-title">Balance by Physical Account</h2>
                        <p class="overview-meta mt-1">Termasuk rekening INACTIVE; setiap saldo dihitung sekali.</p>
                        <p v-if="!state.data.physicalAccounts.length" class="overview-empty">Belum ada Physical Account.</p>
                        <ul v-else class="overview-list">
                            <li v-for="account in state.data.physicalAccounts" :key="account.accountId" class="overview-balance-item">
                                <div class="overview-value-row">
                                    <div class="min-w-0"><p class="overview-name">{{ account.name }}</p><p class="overview-meta">{{ account.code }} · {{ account.status }}</p></div>
                                    <strong class="overview-money">{{ formatRupiah(account.balance) }}</strong>
                                </div>
                                <div class="overview-bar" aria-hidden="true"><div :style="{ width: barWidth(account.balance, state.data.physicalTotal) }"></div></div>
                            </li>
                        </ul>
                    </section>
                    <section class="card overview-panel">
                        <h2 class="section-title">Allocation Distribution</h2>
                        <p class="overview-meta mt-1">Saldo LEAF aktual, bukan persentase policy. GROUP adalah rollup dan tidak ditambahkan lagi ke total.</p>
                        <p v-if="!state.data.allocationLeaves.length" class="overview-empty">Belum ada Allocation LEAF.</p>
                        <ul v-else class="overview-list">
                            <li v-for="leaf in state.data.allocationLeaves" :key="leaf.allocationId" class="overview-balance-item">
                                <div class="overview-value-row">
                                    <div class="min-w-0"><p class="overview-name">{{ leaf.name }}</p><p class="overview-path" :title="leaf.path.map(p => p.name).join(' / ')">{{ leaf.path.map(p => p.name).join(' / ') }}</p><p class="overview-meta">{{ leaf.status }}</p></div>
                                    <strong class="overview-money">{{ formatRupiah(leaf.balance) }}</strong>
                                </div>
                                <div class="overview-bar" aria-hidden="true"><div :style="{ width: barWidth(leaf.balance, state.data.allocationTotal) }"></div></div>
                            </li>
                        </ul>
                        <details v-if="state.data.allocationGroups.length" class="overview-rollups">
                            <summary>GROUP rollups <span class="overview-meta">· bukan saldo tambahan</span></summary>
                            <ul class="mt-3 space-y-3">
                                <li v-for="group in state.data.allocationGroups" :key="group.allocationId" class="overview-group" :style="{ paddingInlineStart: `${Math.min(group.path.length - 1, 4) * 12}px` }">
                                    <div class="overview-value-row"><div class="min-w-0"><p class="overview-name">{{ group.name }}</p><p class="overview-path">{{ group.path.map(p => p.name).join(' / ') }}</p><p class="overview-meta">{{ group.status }}</p></div><span class="overview-money">{{ formatRupiah(group.balance) }}</span></div>
                                </li>
                            </ul>
                        </details>
                    </section>
                </div>
                <section class="card overview-panel">
                    <h2 class="section-title">Transaction Activity — {{ state.data.month }} (WIB)</h2>
                    <p class="overview-meta mt-1">Berdasarkan postedAt. Transfer internal tidak dihitung sebagai dana masuk/keluar eksternal.</p>
                    <div class="overview-activity">
                        <div v-for="row in state.data.activity" :key="row.type" class="overview-activity-item">
                            <span class="overview-tag" :class="['CASH_IN', 'CASH_OUT'].includes(row.type) ? 'overview-external' : ''">{{ row.type==='CASH_OUT_REVERSAL' ? 'Penyesuaian Cash Out (IN)' : row.type==='CASH_IN_REVERSAL' ? 'Penyesuaian Cash In' : ['CASH_IN', 'CASH_OUT'].includes(row.type) ? 'Eksternal' : 'Internal' }}</span>
                            <p class="overview-name mt-2">{{ transactionTypeLabel(row.type) }}</p>
                            <p class="overview-money mt-2">{{ formatRupiah(row.amount) }}</p>
                            <p class="overview-meta mt-1">{{ row.count }} transaksi</p>
                        </div>
                    </div>
                    <p v-if="state.data.grossCashOut" class="text-xs text-slate-500">Gross Cash Out {{ formatRupiah(state.data.grossCashOut.amount) }} · Replacement Debits {{ formatRupiah(state.data.replacementDebits.amount) }} · Reversal Credits {{ formatRupiah(state.data.reversalCredits.amount) }}</p>
                    <div class="overview-net"><span>Net external movement (Cash In − Cash Out)</span><strong class="overview-money">{{ formatRupiah(state.data.netExternalMovement) }}</strong></div>
                </section>
            </template>
            <p v-if="viewer" class="overview-notice overview-loading">Akses VIEWER: transaksi terbaru saja. Ringkasan saldo dan agregat dibatasi untuk ADMIN/FINANCE.</p>
            <section v-if="state.loaded" class="card overview-recent">
                <div class="overview-panel overview-recent-header"><div><h2 class="section-title">Recent Transactions</h2><p class="overview-meta mt-1">10 transaksi POSTED terbaru, independen dari bulan aktivitas.</p></div><RouterLink :to="{ name:'financial-transactions' }" class="overview-link">Transaction History</RouterLink></div>
                <p v-if="!state.recent.length" class="overview-empty overview-panel">Belum ada transaksi POSTED.</p>
                <div v-else class="overview-table-scroll" role="region" aria-label="Transaksi terbaru" tabindex="0">
                    <table class="overview-table"><thead><tr><th scope="col">Posted (WIB)</th><th scope="col">Transaksi</th><th scope="col">Jenis</th><th scope="col" class="text-right">Amount</th></tr></thead>
                        <tbody><tr v-for="transaction in state.recent" :key="transaction.id"><td>{{ formatWibDateTime(transaction.postedAt) }}</td><td><RouterLink :to="{name:'financial-transaction-detail',params:{id:transaction.id}}" class="overview-link overview-transaction-id">{{ transaction.transactionNo }}</RouterLink><span class="overview-posted">POSTED</span></td><td>{{ transaction.correctionTransactionId ? (transaction.type==='CASH_OUT'?'Replacement Cash Out':'Replacement Cash In') : transactionTypeLabel(transaction.type) }}</td><td class="overview-money text-right">{{ formatRupiah(transaction.amount) }}</td></tr></tbody>
                    </table>
                </div>
            </section>
        </template>
    </section>
</template>
<script setup>
import AppMonthPicker from '../components/ui/AppMonthPicker.vue';
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { currentWibMonth } from '../services/dashboard.js';
import { canReadDashboard, initialDashboardState, createDashboardWorkspace } from '../services/dashboard-workspace.js';
import { formatRupiah } from '../utils/money.js';
import { formatWibDateTime, transactionTypeLabel } from '../utils/transaction-history.js';
const auth=useAuthStore(),router=useRouter(),month=ref(currentWibMonth()),state=reactive(initialDashboardState());
const fullAccess=computed(()=>canReadDashboard(auth)),viewer=computed(()=>auth.isAuthenticated&&auth.user?.role==='VIEWER');
const workspace=createDashboardWorkspace({auth,router,state});
const cards=computed(()=>state.data?[
    {title:'Total Physical Balance',amount:state.data.physicalTotal,note:'Saldo saat snapshot, seluruh status rekening'},
    {title:'Total Allocation Balance',amount:state.data.allocationTotal,note:'LEAF sekali; GROUP tidak dihitung ulang'},
    {title:'Net Cash In',amount:state.data.netCashIn??state.data.activity.find(r=>r.type==='CASH_IN').amount,note:`Penerimaan setelah reversal · ${state.data.month} WIB`},
    {title:'Net Cash Out',amount:state.data.netCashOut??state.data.activity.find(r=>r.type==='CASH_OUT').amount,note:`Dana keluar setelah reversal · ${state.data.month} WIB`}
]:[]);
// Presentation-only bar; no displayed/posted monetary values derive from this ratio.
const barWidth=(amount,total)=>total===0?'0%':`${Number(BigInt(amount)*10000n/BigInt(total))/100}%`;
watch(month,()=>{void workspace.refresh(month.value);});
watch(()=>`${auth.isAuthenticated}:${auth.sessionEpoch}:${auth.user?.id}:${auth.user?.role}`,()=>{workspace.reset();void workspace.refresh(month.value);},{flush:'sync'});
onMounted(()=>{void workspace.refresh(month.value);});
onUnmounted(()=>workspace.dispose());
</script>

<style scoped>
.overview { display: grid; gap: var(--space-5); min-width: 0; color: var(--color-text-primary); font-size: var(--body-size); }
.overview-header { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: var(--space-4); }
.overview-header > :first-child { flex: 1 1 320px; }
.overview-toolbar { display: flex; align-items: flex-end; flex-wrap: wrap; gap: var(--space-2); max-width: 100%; }
.overview-filter { display: grid; gap: var(--space-1); min-width: 0; font-size: var(--label-size); color: var(--color-text-secondary); }
.overview-control { min-width: 0; max-width: 100%; height: var(--control-height); padding: 0 var(--space-3); border: 1px solid var(--color-control-border); border-radius: var(--control-radius); background: var(--color-surface); color: var(--color-text-primary); font-size: var(--body-size); }
.overview-button { font-weight: 500; transition: border-color 120ms, background-color 120ms; }
.overview-button:hover:not(:disabled) { border-color: var(--color-primary); background: var(--color-surface-muted); }
.overview button:disabled { opacity: .55; }
.overview :is(.overview-button, input, a, summary, [tabindex]):focus-visible { outline: 2px solid var(--color-primary); outline-offset: 3px; box-shadow: var(--focus-ring); }
.overview-panel { padding: var(--space-4); min-width: 0; }
.overview-meta, .overview-path { font-size: var(--label-size); line-height: 1.6; color: var(--color-text-muted); overflow-wrap: anywhere; }
.overview-path { color: var(--color-text-secondary); }
.overview-kpis, .overview-balances, .overview-activity { display: grid; gap: var(--space-4); min-width: 0; }
.overview-kpi { display: flex; flex-direction: column; gap: var(--space-2); }
.overview-kpi-label { font-size: var(--secondary-size); font-weight: 500; color: var(--color-text-secondary); }
.overview-kpi-value { font-size: var(--kpi-size); font-weight: 600; letter-spacing: -.025em; line-height: 1.3; text-align: right; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; margin-block: var(--space-1); }
.overview-kpi .overview-meta { margin-top: auto; }
.overview-list { margin-top: var(--space-4); display: grid; gap: var(--space-4); }
.overview-value-row { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2); align-items: start; }
.overview-name { font-weight: 500; overflow-wrap: anywhere; }
.overview-money { font-weight: 600; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.overview-value-row > .overview-money { text-align: right; }
.overview-bar { height: 6px; margin-top: var(--space-2); border-radius: var(--control-radius); overflow: hidden; background: var(--color-surface-muted); }
.overview-bar > div { height: 100%; max-width: 100%; border-radius: inherit; background: var(--color-primary); }
.overview-rollups { margin-top: var(--space-5); padding-top: var(--space-3); border-top: 1px solid var(--color-border); }
.overview-rollups summary { cursor: pointer; font-weight: 500; }
.overview-group .overview-money { font-weight: 500; color: var(--color-text-secondary); }
.overview-activity { margin-top: var(--space-4); }
.overview-activity-item { padding: var(--space-3); border-radius: var(--control-radius); background: var(--color-canvas); min-width: 0; }
.overview-tag { display: inline-block; font-size: var(--label-size); color: var(--color-text-secondary); }
.overview-external { color: var(--color-primary-hover); }
.overview-net { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--space-2); padding-top: var(--space-4); margin-top: var(--space-4); border-top: 1px solid var(--color-border); }
.overview-recent { min-width: 0; }
.overview-recent-header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: var(--space-3); }
.overview-link { color: var(--color-primary-hover); font-weight: 500; text-underline-offset: 3px; }
.overview-link:hover { text-decoration: underline; }
.overview-table-scroll { overflow-x: auto; border-radius: 0 0 var(--card-radius) var(--card-radius); }
.overview-table { width: 100%; border-collapse: collapse; text-align: left; }
.overview-table th { font-size: var(--label-size); color: var(--color-text-secondary); font-weight: 500; background: var(--color-canvas); }
.overview-table :is(th, td) { padding: var(--space-3) var(--space-4); border-top: 1px solid var(--color-border); vertical-align: top; }
.overview-table td:first-child { min-width: 110px; font-size: var(--secondary-size); color: var(--color-text-secondary); }
.overview-table td:nth-child(2) { min-width: 150px; }
.overview-table td:nth-child(3) { min-width: 100px; }
.overview-table td:last-child { min-width: 100px; }
.overview-table tr:hover td { background: var(--color-canvas); }
.overview-transaction-id { display: block; overflow-wrap: anywhere; }
.overview-posted { display: inline-block; margin-top: var(--space-1); font-size: 11px; color: var(--color-success); }
.overview-notice { padding: var(--space-3) var(--space-4); border: 1px solid var(--color-border); border-radius: var(--control-radius); overflow-wrap: anywhere; }
.overview-loading { background: var(--color-surface); color: var(--color-text-secondary); }
.overview-warning { color: var(--color-warning); background: #fffbeb; border-color: #fde68a; }
.overview-danger { color: var(--color-danger); background: #fef2f2; border-color: #fecaca; }
.overview-empty { padding-block: var(--space-6); color: var(--color-text-muted); font-size: var(--secondary-size); }
@media (max-width: 639px) {
    .overview-toolbar { width: 100%; justify-content: flex-end; }
    .overview-filter { flex-basis: 100%; justify-items: end; }
}
@media (min-width: 640px) {
    .overview-panel { padding: var(--space-5); }
    .overview-kpis, .overview-activity { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .overview-value-row { grid-template-columns: minmax(0, 1fr) auto; gap: var(--space-3); }
    .overview-value-row > .overview-money { max-width: 180px; }
}
@media (min-width: 1280px) {
    .overview-kpis, .overview-activity { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    .overview-balances { grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; }
}
@media (prefers-reduced-motion: reduce) { .overview-button { transition: none; } }
</style>
