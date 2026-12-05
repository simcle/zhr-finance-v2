<template>
    <section class="cash-out-summary-page" aria-labelledby="cash-out-summary-title">
        <header class="report-header">
            <div><p class="report-eyebrow">Reporting · POSTED Cash Out</p><h1 id="cash-out-summary-title">Cash Out Summary</h1><p>Rekapitulasi pengeluaran berdasarkan pos Allocation.</p></div>
            <div v-if="permitted" class="report-toolbar">
                <button type="button" class="report-export-button" :disabled="!exportReady || exportState.status === 'preparing' || exportState.forbidden" :aria-busy="exportState.status === 'preparing'" title="CSV memakai snapshot baru dengan filter Summary terpilih" @click="exporter.start()"><Download aria-hidden="true" />{{ exportState.status === 'preparing' ? 'Menyiapkan CSV...' : 'Download CSV' }}</button>
                <button type="button" :disabled="busy || state.forbidden" @click="workspace.refresh()">Refresh</button>
            </div>
        </header>
        <p v-if="!permitted" role="alert" class="report-notice">Cash Out Summary hanya tersedia untuk ADMIN dan FINANCE.</p>
        <template v-else>
            <p v-if="exportState.error" role="alert" class="report-notice report-error">{{ exportState.error }}</p>
            <p v-if="exportState.status === 'complete'" role="status" class="sr-only">Unduhan CSV siap.</p>
            <section class="report-panel report-filters" aria-label="Filter Cash Out Summary">
                <AppSelect :model-value="state.filters.rootAllocationId" label="Allocation GROUP / LEAF" :options="allocationOptions" :disabled="state.forbidden" @update:model-value="workspace.setFilters({rootAllocationId:$event})" />
                <AppSelect :model-value="state.filters.accountId" label="Payment Account" :options="accountOptions" :disabled="state.forbidden" @update:model-value="workspace.setFilters({accountId:$event})" />
                <div class="filter-period"><p class="filter-label" aria-hidden="true">Bulan laporan (WIB)</p><AppMonthPicker :model-value="state.filters.month" label="Bulan laporan (WIB)" :disabled="state.forbidden" @update:model-value="workspace.setFilters({month:$event})" /></div>
                <div v-if="state.allocationLoading || state.accountLoading || state.allocationError || state.accountError || state.accountHasNext" class="catalog-feedback">
                    <p v-if="state.allocationLoading || state.accountLoading" role="status">Memuat pilihan Allocation / akun...</p>
                    <p v-if="state.allocationError" role="alert">{{ state.allocationError }} <button type="button" :disabled="state.allocationLoading || state.forbidden" @click="workspace.loadHierarchy()">Coba lagi Allocation</button></p>
                    <p v-if="state.accountError" role="alert">{{ state.accountError }} <button type="button" :disabled="state.accountLoading || state.forbidden" @click="workspace.loadAccounts(true)">Coba lagi daftar akun</button></p>
                    <button v-if="state.accountHasNext" type="button" :disabled="state.accountLoading || state.forbidden" @click="workspace.loadAccounts()">Muat akun berikutnya</button>
                </div>
            </section>
            <div v-if="state.loading" class="report-loading" role="status"><span>Memuat Cash Out Summary...</span><div aria-hidden="true" class="report-kpis"><div v-for="n in 3" :key="n" class="loading-card"></div></div></div>
            <p v-if="state.error" role="alert" class="report-notice report-error">{{ state.error }} <button v-if="!state.forbidden" type="button" :disabled="busy" @click="workspace.refresh()">Coba lagi</button></p>
            <template v-if="state.summary">
                <div class="report-kpis" aria-label="Ringkasan Cash Out">
                    <article class="report-panel"><h2>Total Cash Out</h2><strong>{{ formatRupiah(state.summary.totals.totalCashOut) }}</strong><p>Gross debit Cash Out dalam filter terpilih.</p></article>
                    <article class="report-panel"><h2>Unique Transactions</h2><strong>{{ state.summary.totals.uniqueTransactionCount.toLocaleString('id-ID') }}</strong><p>Transaksi debit Cash Out unik (ordinary + replacement).</p></article>
                    <article class="report-panel"><h2>Allocation Entries</h2><strong>{{ state.summary.totals.allocationEntryCount.toLocaleString('id-ID') }}</strong><p>Debit LEAF; bukan pengeluaran tambahan.</p></article>
                </div>
                <p class="report-meta summary-snapshot">{{ state.summary.month }} · basis postedAt / WIB · Hierarchy revision {{ state.summary.hierarchyRevision }}.<br>Snapshot: {{ formatWibDateTime(state.summary.snapshotAt) }} · Cutoff: {{ formatWibDateTime(state.summary.cutoffExclusive) }}.</p>
                <p v-if="state.summary.totals.ordinaryCashOut" class="report-meta">Ordinary {{ formatRupiah(state.summary.totals.ordinaryCashOut.amount) }} · Replacement Debits {{ formatRupiah(state.summary.totals.replacementDebits.amount) }} · Reversal Credits {{ formatRupiah(state.summary.totals.reversalCredits.amount) }} · Net Cash Out {{ formatRupiah(state.summary.totals.netCashOut) }} · {{ state.summary.totals.activityTransactionCount }} aktivitas ({{ state.summary.totals.reversalTransactionCount }} reversal).</p>
                <section class="report-panel" aria-labelledby="expense-distribution-title">
                    <div class="section-header"><div><h2 id="expense-distribution-title">Expense Distribution</h2><p>Distribusi gross debit setelah filter; reversal tidak menjadi persentase negatif.</p></div><span class="context-badge">{{ state.summary.scope.kind === 'ALL' ? 'Root GROUP' : 'Scope terpilih' }}</span></div>
                    <p v-if="!segments.length" role="status" class="report-empty">Tidak ada debit Cash Out untuk distribusi gross pada periode dan filter ini.</p>
                    <div v-else class="distribution-layout">
                        <figure class="distribution-chart">
                            <svg viewBox="0 0 220 220" role="img" aria-labelledby="distribution-svg-title distribution-svg-description">
                                <title id="distribution-svg-title">Distribusi Cash Out {{ state.summary.month }}</title>
                                <desc id="distribution-svg-description">Kategori tidak tumpang tindih. Nama, Rupiah dan persentase lengkap tersedia dalam legenda dan tabel Allocation.</desc>
                                <circle cx="110" cy="110" r="78" fill="none" stroke="#f1f5f9" stroke-width="24" />
                                <g transform="rotate(-90 110 110)"><circle v-for="segment in segments" :key="segment.node.allocationId" cx="110" cy="110" r="78" fill="none" stroke-width="24" pathLength="1000000" :stroke="color(segment.node.allocationId)" :stroke-dasharray="`${segment.length} ${1000000-segment.length}`" :stroke-dashoffset="-segment.start"><title>{{ segment.node.name }}: {{ formatRupiah(segment.node.totalCashOut) }} ({{ formatCashOutShare(segment.node.shareOfFilteredTotalBps) }})</title></circle></g>
                                <text x="110" y="106" text-anchor="middle" class="chart-label">Cash Out</text><text x="110" y="129" text-anchor="middle" class="chart-count">{{ state.summary.totals.uniqueTransactionCount.toLocaleString('id-ID') }} transaksi</text>
                            </svg>
                            <figcaption class="sr-only">Total Cash Out {{ formatRupiah(state.summary.totals.totalCashOut) }}.</figcaption>
                        </figure>
                        <ul class="distribution-legend" aria-label="Kategori distribusi Cash Out">
                            <li v-for="segment in segments" :key="segment.node.allocationId" :data-allocation-id="segment.node.allocationId"><span class="legend-swatch" :style="{background:color(segment.node.allocationId)}" aria-hidden="true"></span><span class="legend-name">{{ segment.node.name }}<small>{{ segment.node.nodeKind }}</small></span><span class="legend-value">{{ formatRupiah(segment.node.totalCashOut) }}<small>{{ formatCashOutShare(segment.node.shareOfFilteredTotalBps) }}</small></span></li>
                        </ul>
                    </div>
                    <p class="report-meta">Kategori grafik tidak menggabungkan ancestor dengan descendant. Persentase dibulatkan oleh backend dan dapat tidak berjumlah tepat 100%.</p>
                </section>
                <section class="report-panel" aria-labelledby="expense-hierarchy-title">
                    <div class="section-header"><h2 id="expense-hierarchy-title">Cash Out by Allocation</h2><button type="button" :disabled="state.detailLoading" @click="workspace.openTransactions(state.filters.rootAllocationId)">Lihat transaksi scope ini</button></div>
                    <p class="report-meta">Klasifikasi memakai hierarchy dan nama Allocation terkini, termasuk untuk bulan historis. GROUP adalah rollup LEAF; total tidak menjumlahkan GROUP dan LEAF kembali. Cash Out bukan klasifikasi laba atau beban akrual.</p>
                    <p v-if="!state.summary.nodes.length" role="status" class="report-empty">Tidak ada Allocation pada scope ini.</p>
                    <div v-else class="report-table-scroll" role="region" aria-label="Ringkasan pengeluaran Allocation" tabindex="0">
                        <table class="hierarchy-table"><caption class="sr-only">GROUP rollup dan atribusi LEAF; nilai dari backend</caption><thead><tr><th scope="col">Pos Allocation</th><th scope="col">Type / Status</th><th scope="col" class="amount">Total Cash Out</th><th scope="col" class="amount">Reversal Credits</th><th scope="col" class="amount">Net Cash Out</th><th scope="col" class="amount">% gross</th><th scope="col">Transactions</th></tr></thead><tbody>
                            <tr v-for="node in visibleNodes" :key="node.allocationId" :data-kind="node.nodeKind" :data-depth="node.depth">
                                <th scope="row"><div class="node-label" :style="{paddingLeft:Math.min(node.depth,8)*12+'px'}"><button v-if="node.nodeKind === 'GROUP'" type="button" class="tree-toggle" :aria-expanded="!collapsed.has(node.allocationId)" :aria-label="(collapsed.has(node.allocationId)?'Expand ':'Collapse ')+node.name" @click="toggle(node.allocationId)">{{ collapsed.has(node.allocationId) ? '▸' : '▾' }}</button><span v-else class="leaf-mark" aria-hidden="true">•</span><span>{{ node.name }}<small v-if="node.depth > 8">Level {{ node.depth }}</small></span></div></th>
                                <td><span class="kind-badge" :class="{'group-badge':node.nodeKind==='GROUP'}">{{ node.nodeKind }}</span><small class="node-status">{{ node.status }}</small></td><td class="amount">{{ formatRupiah(node.totalCashOut) }}</td><td class="amount">{{ formatRupiah(node.reversalCredits?.amount??0) }}</td><td class="amount">{{ formatRupiah(node.netCashOut??node.totalCashOut) }}</td><td class="amount">{{ formatCashOutShare(node.shareOfFilteredTotalBps) }}</td><td><button type="button" class="row-action" :disabled="state.detailLoading && state.detailScope===node.allocationId" :aria-label="'Lihat transaksi '+node.name" @click="workspace.openTransactions(node.allocationId)">View Transactions</button></td>
                            </tr>
                        </tbody></table>
                    </div>
                </section>
            </template>
            <Dialog :open="state.detailScope !== null" :initial-focus="modalCloseButton" class="relative z-50" @close="workspace.closeTransactions()">
                <div class="fixed inset-0 bg-slate-950/40" aria-hidden="true"></div>
                <div class="fixed inset-0 flex items-center justify-center p-3 sm:p-6">
                    <DialogPanel class="flex max-h-[85vh] w-full max-w-[920px] flex-col overflow-hidden rounded-lg border border-slate-200 bg-white text-slate-900 shadow-sm">
                        <header class="transaction-modal-header">
                            <div>
                                <DialogTitle id="cash-out-transactions-title" class="text-base font-semibold">Transaksi Cash Out</DialogTitle>
                                <DialogDescription class="detail-scope text-[13px] text-slate-600">{{ scopeLabel }} · {{ state.filters.month }} (WIB)</DialogDescription>
                            </div>
                            <button ref="modalCloseButton" type="button" class="transaction-modal-close" aria-label="Tutup transaksi Cash Out" @click="workspace.closeTransactions()"><X :size="18" aria-hidden="true" /></button>
                        </header>
                        <div class="transaction-modal-body" :aria-busy="state.detailLoading">
                            <p v-if="state.detailLoading" role="status" class="report-empty">Memuat transaksi Cash Out...</p>
                            <p v-if="state.detailError" role="alert" class="report-notice report-error">{{ state.detailError }} <button type="button" :disabled="state.detailLoading || state.forbidden" @click="workspace.retryDetail()">Coba lagi transaksi</button></p>
                            <template v-if="state.detail">
                                <p class="detail-totals">Total scope transaksi: <strong>{{ formatRupiah(state.detail.totals.totalCashOut) }}</strong> · {{ state.detail.totals.uniqueTransactionCount.toLocaleString('id-ID') }} transaksi debit. <span v-if="state.detail.totals.reversalCredits">Reversal Credits {{ formatRupiah(state.detail.totals.reversalCredits.amount) }} · Net Cash Out {{ formatRupiah(state.detail.totals.netCashOut) }}.</span></p>
                                <p class="report-meta detail-snapshot">{{ state.detail.month }} · basis postedAt / WIB · Hierarchy revision {{ state.detail.hierarchyRevision }}.<br>Snapshot: {{ formatWibDateTime(state.detail.snapshotAt) }} · Cutoff: {{ formatWibDateTime(state.detail.cutoffExclusive) }}.</p>
                                <p v-if="snapshotChanged" role="status" class="report-notice">Summary dan transaksi melihat data berbeda. Nilai masing-masing tetap mengikuti respons backend; gunakan Refresh untuk memuat ulang.</p>
                                <p v-if="!state.detail.rows.length" role="status" class="report-empty">Tidak ada transaksi Cash Out pada halaman ini.</p>
                                <div v-else class="report-table-scroll" role="region" aria-label="Transaksi Cash Out" tabindex="0"><table class="transaction-table"><caption class="sr-only">Transaksi POSTED Cash Out dalam scope; ID lengkap tetap tersedia</caption><thead><tr><th scope="col">Posting (WIB)</th><th scope="col">Transaction</th><th scope="col">Type / Direction</th><th scope="col" class="amount">Amount</th><th scope="col">Payment Account</th><th scope="col">Allocation LEAF</th><th scope="col">Detail</th></tr></thead><tbody>
                                    <tr v-for="row in state.detail.rows" :key="row.transactionId"><td class="posted-date">{{ formatWibDateTime(row.postedAt) }}</td><th scope="row" class="transaction-number"><span :title="row.transactionNo" :aria-label="row.transactionNo">{{ row.transactionNo }}</span></th><td>{{ row.type==='CASH_OUT_REVERSAL'?'Cash Out Reversal':row.correctionTransactionId?'Replacement Cash Out':'Cash Out' }} · {{ row.direction??'OUT' }}</td><td class="amount">{{ formatRupiah(row.amount) }}</td><td><span v-if="accountLabel(row.accountId)" class="entity-label">{{ accountLabel(row.accountId) }}</span><code>{{ row.accountId }}</code></td><td><span v-if="allocationLabel(row.allocationId)" class="entity-label">{{ allocationLabel(row.allocationId) }}</span><code>{{ row.allocationId }}</code></td><td><RouterLink :to="{name:'financial-transaction-detail',params:{id:row.transactionId}}" :aria-label="'Lihat detail '+row.transactionNo">Detail</RouterLink></td></tr>
                                </tbody></table></div>
                            </template>
                            <p class="report-meta snapshot-note">Summary, transaksi dan halaman berikutnya memakai snapshot terpisah; periode/filter tidak membekukan data. Label dari katalog adalah metadata terkini. Deskripsi tersedia di Transaction Detail.</p>
                        </div>
                        <footer class="transaction-modal-footer">
                            <nav class="report-pagination" aria-label="Halaman transaksi Cash Out"><span>Halaman {{ state.page }}<small v-if="state.detail && !state.detail.pagination.hasMore"> · Akhir daftar</small></span><div><button type="button" :disabled="state.detailLoading || !state.detail || state.page<=1" @click="workspace.previous()">Previous</button><button type="button" :disabled="state.detailLoading || !state.detail?.pagination.hasMore" @click="workspace.next()">Next</button></div></nav>
                            <button type="button" @click="workspace.closeTransactions()">Tutup</button>
                        </footer>
                    </DialogPanel>
                </div>
            </Dialog>
        </template>
    </section>
</template>

<script setup>
import { computed, reactive, ref, watch, onMounted, onUnmounted } from 'vue';
import { useRouter, RouterLink } from 'vue-router';
import { Download, X } from 'lucide-vue-next';
import { Dialog, DialogPanel, DialogTitle, DialogDescription } from '@headlessui/vue';
import { initialReportExportState, createReportExportWorkspace, validReportExportFilters } from '../services/report-export.js';
import { useAuthStore } from '../stores/auth.js';
import AppSelect from '../components/ui/AppSelect.vue';
import AppMonthPicker from '../components/ui/AppMonthPicker.vue';
import { canReadCashOutSummary, initialCashOutSummaryState, createCashOutSummaryWorkspace, cashOutDonutSegments, formatCashOutShare } from '../services/cash-out-summary-report.js';
import { allocationDisplayRows } from '../services/allocation-balance-report.js';
import { formatRupiah } from '../utils/money.js';
import { formatWibDateTime } from '../utils/transaction-history.js';
const auth = useAuthStore(), router = useRouter(), state = reactive(initialCashOutSummaryState()), collapsed = ref(new Set()), modalCloseButton = ref(null);
const workspace = createCashOutSummaryWorkspace({ auth, router, state });
const permitted = computed(() => canReadCashOutSummary(auth));
const busy = computed(() => state.loading || state.detailLoading || state.allocationLoading || state.accountLoading);
const exportState = reactive(initialReportExportState());
const exportFilters = computed(() => ({ month: state.filters.month, rootAllocationId: state.filters.rootAllocationId, accountId: state.filters.accountId }));
const exportReady = computed(() => permitted.value && !!state.summary && !state.loading && !state.error && !state.forbidden &&
    state.summary.month === state.filters.month && state.summary.appliedFilters.rootAllocationId === (state.filters.rootAllocationId || null) &&
    state.summary.appliedFilters.accountId === (state.filters.accountId || null) && validReportExportFilters('cash-out-summary', exportFilters.value));
const exporter = createReportExportWorkspace({ auth, router, state: exportState, report: 'cash-out-summary', filters: () => exportFilters.value, available: () => exportReady.value });
watch(() => [JSON.stringify(exportFilters.value), exportReady.value, auth.sessionEpoch, auth.isAuthenticated, auth.user?.id, auth.user?.role], () => exporter.cancel(), { flush: 'sync' });
onUnmounted(() => exporter.dispose());
const allocationMetadata = computed(() => {
    const result = new Map(state.allocations.map(n => [n.id, { ...n, allocationId: n.id }]));
    for (const n of [...(state.summary?.scope.ancestorPath ?? []), ...(state.summary?.nodes ?? [])]) result.set(n.allocationId, n);
    return result;
});
const allocationOptions = computed(() => {
    const nodes = [...allocationMetadata.value.values()], names = new Map();
    for (const n of nodes) names.set(n.name, (names.get(n.name) ?? 0) + 1);
    const options = [{ value: '', label: 'All Allocations' }, ...nodes.map(n => {
        const parent = allocationMetadata.value.get(n.parentId);
        return { value: n.allocationId, label: `${parent ? parent.name+' › ' : ''}${n.name} · ${n.nodeKind} · ${n.status}${names.get(n.name)>1 ? ' · '+n.allocationId.slice(-8) : ''}` };
    })];
    if (state.filters.rootAllocationId && !options.some(o => o.value === state.filters.rootAllocationId)) options.push({ value: state.filters.rootAllocationId, label: state.filters.rootAllocationId });
    return options;
});
const accountMetadata = computed(() => {
    const items = new Map(state.accounts.map(a => [a.id, a]));
    if (state.selectedAccount) items.set(state.selectedAccount.id, state.selectedAccount);
    return items;
});
const accountOptions = computed(() => {
    const options = [{ value: '', label: 'All Payment Accounts' }, ...[...accountMetadata.value.values()].map(a => ({ value: a.id, label: `${a.code} — ${a.name} (${a.status})` }))];
    if (state.filters.accountId && !options.some(o => o.value === state.filters.accountId)) options.push({ value: state.filters.accountId, label: state.filters.accountId });
    return options;
});
const accountLabel = id => { const a = accountMetadata.value.get(id); return a ? `${a.code} — ${a.name}` : ''; };
const allocationLabel = id => allocationMetadata.value.get(id)?.name ?? '';
const scopeLabel = computed(() => state.detailScope === '' ? 'All Allocations' : allocationLabel(state.detailScope) || state.detailScope);
const visibleNodes = computed(() => allocationDisplayRows(state.summary?.nodes ?? [], collapsed.value).filter(n => !n.hidden));
const segments = computed(() => state.summary ? cashOutDonutSegments(state.summary) : []);
const palette = ['#2563eb', '#0f766e', '#7c3aed', '#b45309', '#475569', '#be185d'];
const color = id => palette[[...id].reduce((n, char) => (n * 31 + char.charCodeAt(0)) % 65521, 0) % palette.length];
const snapshotChanged = computed(() => {
    const s = state.summary, d = state.detail;
    return s && d && (s.hierarchyRevision !== d.hierarchyRevision || state.detailScope === state.filters.rootAllocationId &&
        (s.totals.totalCashOut !== d.totals.totalCashOut || s.totals.uniqueTransactionCount !== d.totals.uniqueTransactionCount || s.totals.netCashOut !== d.totals.netCashOut || s.totals.reversalTransactionCount !== d.totals.reversalTransactionCount));
});
const toggle = id => { const next = new Set(collapsed.value); next.has(id) ? next.delete(id) : next.add(id); collapsed.value = next; };
watch(() => state.summary, () => { collapsed.value = new Set(); });
watch(() => [auth.sessionEpoch, auth.isAuthenticated, auth.user?.id, auth.user?.role], () => { workspace.reset(); if (permitted.value) void workspace.start(); }, { flush: 'sync' });
onMounted(() => workspace.start());
onUnmounted(() => workspace.dispose());
</script>

<style scoped>
.cash-out-summary-page{max-width:1100px;margin-inline:auto;min-width:0;display:grid;gap:16px;color:var(--color-text-primary);--app-select-radius:5px;--app-select-menu-shadow:0 2px 6px #0f172a12;--app-select-option-padding:8px;}
.transaction-modal-header,.transaction-modal-footer{display:flex;flex-shrink:0;align-items:center;justify-content:space-between;gap:12px;padding:16px 20px;}.transaction-modal-header{align-items:start;border-bottom:1px solid var(--color-border);}.transaction-modal-header>div{min-width:0;overflow-wrap:anywhere;}.transaction-modal-body{min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:0 20px 16px;}.transaction-modal-footer{border-top:1px solid var(--color-border);justify-content:flex-end;flex-wrap:wrap;}.transaction-modal-footer .report-pagination{flex:1;margin:0;}.transaction-modal-close{display:flex;align-items:center;justify-content:center;flex-shrink:0;width:40px;padding:0;}.transaction-modal-close:focus-visible{padding:0;}
.report-toolbar{display:flex;gap:8px;align-items:center;}.report-export-button{display:inline-flex;align-items:center;gap:8px;}.report-export-button :deep(svg){width:16px;height:16px;}
.report-header,.section-header{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;}.report-header{align-items:start;}h1{font-size:24px;font-weight:600;line-height:1.4;}h2{font-size:15px;font-weight:600;}p{font-size:13px;line-height:1.6;color:var(--color-text-secondary);}.report-eyebrow{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:var(--color-text-muted);margin-bottom:4px;}
button{min-height:40px;padding:0 14px;border:1px solid var(--color-control-border);border-radius:5px;background:white;font-size:13px;cursor:pointer;}button:hover:not(:disabled){background:var(--color-canvas);border-color:#94a3b8;}button:focus-visible{border:2px solid var(--color-primary);padding-inline:13px;outline:none;box-shadow:none;}button:disabled{opacity:.5;cursor:not-allowed;}a{color:var(--color-primary);}a:focus-visible{outline:2px solid var(--color-primary);outline-offset:2px;}
.report-panel{min-width:0;border:1px solid var(--color-border);border-radius:8px;background:white;padding:20px;}.report-filters{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) 200px;gap:12px 16px;align-items:start;padding:16px;}.filter-period{width:200px;max-width:100%;justify-self:end;}.filter-label,.report-filters :deep(.app-select-label){font-size:12px;line-height:16px;font-weight:500;color:var(--color-text-secondary);margin:0 0 8px;}.report-filters :deep(.app-select-trigger),.report-filters :deep(.month-trigger){height:40px;border-radius:5px;box-shadow:none;outline:none;}.report-filters :deep(.month-trigger){width:100%;}.report-filters :deep(.app-select-trigger:focus-visible),.report-filters :deep(.month-trigger:focus-visible){border:2px solid var(--color-primary);padding-inline:11px;outline:none;box-shadow:none;}.report-filters :deep(.app-select-menu li>span){white-space:normal;overflow-wrap:anywhere;}.catalog-feedback{grid-column:1 / -1;display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;}.catalog-feedback p{font-size:12px;}.catalog-feedback button{min-height:36px;font-size:12px;}
.report-kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;}.report-kpis h2{font-size:13px;font-weight:500;color:var(--color-text-secondary);}.report-kpis strong{display:block;margin:8px 0 4px;font-size:26px;font-weight:600;font-variant-numeric:tabular-nums;overflow-wrap:anywhere;}.report-kpis article:first-child strong{color:var(--color-primary);}.report-kpis p{font-size:12px;}.loading-card{height:116px;background:var(--color-surface-muted);border:1px solid var(--color-border);border-radius:8px;}.report-loading>span{display:block;font-size:13px;margin-bottom:8px;}.report-meta{font-size:12px;color:var(--color-text-muted);}.report-notice{padding:12px;border:1px solid var(--color-border);border-radius:5px;background:var(--color-surface-muted);}.report-error{background:#fef2f2;color:var(--color-danger);}.report-empty{padding-block:24px;}.context-badge,.kind-badge{display:inline-block;font-size:11px;border-radius:4px;background:#f1f5f9;color:#475569;padding:3px 6px;}.group-badge{background:#eff6ff;color:#1d4ed8;}.node-status{display:block;font-size:11px;color:var(--color-text-muted);margin-top:3px;}
.distribution-layout{display:grid;grid-template-columns:240px minmax(0,1fr);gap:24px;align-items:center;margin-block:16px;}.distribution-chart{width:220px;max-width:100%;margin:0 auto;}.distribution-chart svg{display:block;width:100%;height:auto;}.chart-label{font-size:14px;font-weight:600;fill:var(--color-text-primary);}.chart-count{font-size:12px;fill:var(--color-text-muted);}.distribution-legend{list-style:none;padding:0;margin:0;min-width:0;max-height:340px;overflow:auto;}.distribution-legend li{display:grid;grid-template-columns:10px minmax(0,1fr) auto;gap:10px;align-items:start;padding:10px 0;border-bottom:1px solid var(--color-border);font-size:13px;}.legend-swatch{width:9px;height:9px;border-radius:2px;margin-top:5px;}.legend-name{overflow-wrap:anywhere;}.distribution-legend small{display:block;font-size:11px;color:var(--color-text-muted);margin-top:3px;}.legend-value{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;}
.report-table-scroll{overflow-x:auto;margin-top:12px;}.report-table-scroll:focus-visible{outline:2px solid var(--color-primary);outline-offset:2px;}table{width:100%;border-collapse:collapse;font-size:13px;}th,td{padding:10px 12px;border-bottom:1px solid var(--color-border);text-align:left;vertical-align:top;}thead{background:var(--color-canvas);font-size:12px;color:var(--color-text-secondary);}tbody th{font-weight:500;}tbody tr:hover{background:var(--color-canvas);}.amount{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;}.node-label{display:flex;gap:8px;align-items:start;min-width:130px;overflow-wrap:anywhere;}.node-label>span:last-child{min-width:0;}.node-label small{display:block;color:var(--color-text-muted);font-size:11px;}.tree-toggle{min-height:24px;width:24px;flex-shrink:0;padding:0;border-color:transparent;}.tree-toggle:focus-visible{padding:0;}.leaf-mark{display:inline-block;min-width:24px;text-align:center;color:#94a3b8;}.row-action{font-size:12px;min-height:36px;padding-inline:10px;white-space:nowrap;}.row-action:focus-visible{padding-inline:9px;}.detail-scope{overflow-wrap:anywhere;}.detail-totals{margin-top:12px;}.detail-totals strong{color:var(--color-text-primary);font-variant-numeric:tabular-nums;}.transaction-table{min-width:850px;}.transaction-number{max-width:190px;}.transaction-number>span{display:block;max-width:180px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}.posted-date{white-space:nowrap;font-size:12px;}.entity-label{display:block;font-size:12px;max-width:200px;overflow-wrap:anywhere;}code{display:block;font-size:11px;line-height:1.7;white-space:nowrap;user-select:text;color:var(--color-text-muted);}.report-pagination{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:16px;font-size:13px;}.report-pagination div{display:flex;gap:8px;}.snapshot-note{margin-top:12px;}
@media(max-width:767px){.transaction-modal-header,.transaction-modal-footer{padding:12px;}.transaction-modal-body{padding:0 12px 12px;}.transaction-modal-footer .report-pagination{flex-basis:100%;}.report-filters{grid-template-columns:1fr;}.filter-period{justify-self:start;}.report-panel{padding:16px;}.report-kpis{grid-template-columns:1fr;}.report-kpis strong{font-size:24px;}.distribution-layout{grid-template-columns:1fr;gap:12px;}.distribution-chart{width:200px;}.distribution-legend{max-height:300px;}.hierarchy-table{min-width:620px;}.legend-value{font-size:12px;}}
</style>
