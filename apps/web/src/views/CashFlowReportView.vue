<template>
    <section class="cash-flow-page" aria-labelledby="cash-flow-title">
        <header class="report-header">
            <div><h1 id="cash-flow-title">Cash Flow Report</h1><p>Arus kas berdasarkan tanggal posting.</p></div>
            <div v-if="permitted" class="report-toolbar"><AppMonthPicker v-model="month" label="Bulan laporan (WIB)" /><button type="button" :disabled="state.loading" @click="workspace.refresh(month)">Refresh</button><button type="button" class="report-export-button" :disabled="!exportReady || exportState.status==='preparing' || exportState.forbidden" :aria-busy="exportState.status==='preparing'" title="CSV menggunakan data saat diekspor dan dapat berbeda dari tampilan saat ini." @click="exporter.start()"><Download :size="16" aria-hidden="true" /><span>{{ exportState.status==='preparing' ? 'Preparing CSV...' : 'Export CSV' }}</span></button></div>
        </header>
        <p v-if="permitted && exportState.error" role="alert" class="report-notice report-error report-export-feedback">{{ exportState.error }}</p>
        <p v-else-if="permitted && exportState.status==='complete'" role="status" class="sr-only">Unduhan CSV dimulai.</p>
        <p v-if="!permitted" role="alert" class="report-notice">Cash Flow Report hanya tersedia untuk ADMIN dan FINANCE.</p>
        <template v-else>
            <p v-if="state.loading" role="status" class="report-notice">Memuat laporan {{ month }}...</p>
            <div v-if="state.error" role="alert" class="report-notice report-error">{{ state.error }} <button type="button" :disabled="state.loading" @click="workspace.refresh(month)">Coba lagi</button></div>
            <p v-if="state.stale" role="status" class="report-notice">Data lama ditampilkan; refresh terakhir gagal.</p>
            <template v-if="state.data">
                <p class="report-meta">Periode {{ state.data.month }} · Asia/Jakarta (WIB) · POSTED · basis postedAt.<br>Cutoff eksklusif: {{ formatWibDateTime(state.data.cutoffExclusive) }}. Laporan dapat berubah karena transaksi yang terlambat commit.</p>
                <div class="report-kpis"><article v-for="card in cards" :key="card.label" class="report-panel"><h2>{{ card.label }}</h2><strong>{{ formatRupiah(card.metric.amount) }}</strong><p>{{ card.metric.count === undefined ? 'Arus kas eksternal, bukan laba akuntansi' : `${card.metric.count} transaksi` }}<span v-if="card.internal"> · Pergerakan internal</span></p></article></div>
                <p v-if="state.data.totals.ordinaryCashOut" class="report-meta">Ordinary Cash Out {{ formatRupiah(state.data.totals.ordinaryCashOut.amount) }} · Replacement Debits {{ formatRupiah(state.data.totals.replacementDebits.amount) }} · Gross Cash Out {{ formatRupiah(state.data.totals.grossCashOut.amount) }} · Reversal Credits {{ formatRupiah(state.data.totals.reversalCredits.amount) }}. Net Cash Out dapat negatif; reversal bukan Cash In.</p>
                <p v-if="state.data.totals.ordinaryCashIn" class="report-meta">Ordinary Cash In {{ formatRupiah(state.data.totals.ordinaryCashIn.amount) }} · Replacement {{ formatRupiah(state.data.totals.replacementCredits.amount) }} · Reversal {{ formatRupiah(state.data.totals.reversalDebits.amount) }} · Net Cash In {{ formatRupiah(state.data.totals.netCashIn) }}. Reversal adalah penyesuaian Cash In, bukan Cash Out.</p>
                <section class="report-panel report-internal" aria-label="Aktivitas internal"><h2>Allocation Reallocation</h2><p>{{ formatRupiah(state.data.totals.allocationReallocation.amount) }} · {{ state.data.totals.allocationReallocation.count }} transaksi. Pemindahan Allocation internal; tidak termasuk arus kas eksternal.</p></section>
                <section class="report-panel" aria-labelledby="daily-chart-title">
                    <h2 id="daily-chart-title">Arus kas harian — {{ state.data.month }}</h2>
                    <p class="chart-legend"><span>■ Gross Cash In</span><span>■ Gross Cash Out</span><span style="color:#0f766e">■ Cash Out Reversal</span><span style="color:#b45309">■ Cash In Reversal</span></p>
                    <p v-if="externalEmpty" role="status" class="report-meta">Tidak ada Cash In, reversal, atau Cash Out POSTED pada periode ini hingga cutoff.</p>
                    <svg v-else viewBox="-110 0 1110 140" role="img" aria-labelledby="cash-flow-chart-title cash-flow-chart-description">
                        <title id="cash-flow-chart-title">Gross Cash In, Cash In Reversal, Gross Cash Out dan Cash Out Reversal harian</title><desc id="cash-flow-chart-description">Grafik menggunakan skala piksel; nominal Rupiah lengkap dan net harian tersedia pada tabel di bawah.</desc>
                        <g class="chart-y-axis" aria-label="Skala Rupiah">
                            <g v-for="tick in chartScale.ticks" :key="tick.value.toString()" class="chart-y-tick">
                                <line x1="30" :y1="tick.y" x2="990" :y2="tick.y" :stroke="tick.value === 0n ? '#cbd5e1' : '#e2e8f0'" />
                                <text x="18" :y="tick.y" dy="0.35em" text-anchor="end" fill="#64748b" font-size="12">{{ tick.label }}<title>{{ tick.fullLabel }}</title></text>
                            </g>
                        </g>
                        <g v-for="(day,index) in state.data.daily" :key="day.date">
                            <rect :x="35+index*30" :y="105-barHeight(day.cashIn.amount)" width="8" :height="barHeight(day.cashIn.amount)" fill="#2563eb"><title>{{ day.date }} Cash In {{ formatRupiah(day.cashIn.amount) }}</title></rect>
                            <rect :x="45+index*30" :y="105-barHeight(day.cashOut.amount)" width="8" :height="barHeight(day.cashOut.amount)" fill="#64748b"><title>{{ day.date }} Cash Out {{ formatRupiah(day.cashOut.amount) }}</title></rect>
                            <rect v-if="day.reversalDebits" :x="56+index*30" :y="105-barHeight(day.reversalDebits.amount)" width="6" :height="barHeight(day.reversalDebits.amount)" fill="#b45309"><title>{{ day.date }} Cash In Reversal {{ formatRupiah(day.reversalDebits.amount) }}</title></rect>
                            <rect v-if="day.reversalCredits" :x="63+index*30" :y="105-barHeight(day.reversalCredits.amount)" width="6" :height="barHeight(day.reversalCredits.amount)" fill="#0f766e"><title>{{ day.date }} Cash Out Reversal {{ formatRupiah(day.reversalCredits.amount) }}</title></rect>
                            <text v-if="index%5===0 || index===state.data.daily.length-1" :x="45+index*30" y="125" text-anchor="middle" fill="#64748b" font-size="12">{{ day.date.slice(8) }}</text>
                        </g>
                    </svg>
                    <p class="report-meta">Skala visual dibulatkan ke piksel; nilai tepat tersedia di tabel. Transfer internal tidak masuk grafik.</p>
                </section>
                <section class="report-panel"><h2>Daily Breakdown</h2><div class="report-table-scroll" role="region" aria-label="Rincian arus kas harian" tabindex="0"><table><caption class="sr-only">Nilai harian otoritatif dalam Rupiah, berdasarkan tanggal posting WIB</caption><thead><tr><th scope="col">Date (WIB)</th><th scope="col">Gross Cash In</th><th scope="col">Cash In Reversal</th><th scope="col">Net Cash In</th><th scope="col">Gross Cash Out</th><th scope="col">Cash Out Reversal</th><th scope="col">Net Cash Out</th><th scope="col">Net Movement</th></tr></thead><tbody><tr v-for="day in state.data.daily" :key="day.date"><th scope="row">{{ dateLabel(day.date) }}</th><td>{{ formatRupiah(day.cashIn.amount) }}</td><td>{{ formatRupiah(day.reversalDebits?.amount??0) }}</td><td>{{ formatRupiah(day.netCashIn??day.cashIn.amount) }}</td><td>{{ formatRupiah(day.cashOut.amount) }}</td><td>{{ formatRupiah(day.reversalCredits?.amount??0) }}</td><td>{{ formatRupiah(day.netCashOut??day.cashOut.amount) }}</td><td>{{ formatRupiah(day.netExternalMovement) }}</td></tr></tbody></table></div></section>
                <p class="report-meta">Net Cash Flow bukan laba akuntansi. Acceptance index dan beban produksi tetap merupakan prasyarat terpisah.</p>
            </template>
        </template>
    </section>
</template>
<script setup>
import {computed,reactive,ref,onMounted,onUnmounted,watch} from 'vue';
import {useRouter} from 'vue-router';
import {Download} from 'lucide-vue-next';
import {initialReportExportState,createReportExportWorkspace,validReportExportFilters} from '../services/report-export.js';
import {useAuthStore} from '../stores/auth.js';
import AppMonthPicker from '../components/ui/AppMonthPicker.vue';
import {currentWibMonth} from '../services/dashboard.js';
import {canReadCashFlow,initialCashFlowState,createCashFlowWorkspace,cashFlowBarHeight,cashFlowChartScale} from '../services/cash-flow-report.js';
import {formatRupiah} from '../utils/money.js';
import {formatWibDateTime} from '../utils/transaction-history.js';
const auth=useAuthStore(),router=useRouter(),month=ref(currentWibMonth()),state=reactive(initialCashFlowState());
const permitted=computed(()=>canReadCashFlow(auth));
const workspace=createCashFlowWorkspace({auth,router,state});
const cards=computed(()=>state.data?[{label:'Gross Cash In',metric:state.data.totals.cashIn},{label:'Net Cash Out',metric:{amount:state.data.totals.netCashOut??state.data.totals.cashOut.amount}},{label:'Net Cash Flow',metric:{amount:state.data.totals.netExternalMovement}},{label:'Book Transfer',metric:state.data.totals.bookTransfer,internal:true}]:[]);
const maximum=computed(()=>Math.max(0,...(state.data?.daily??[]).flatMap(day=>[day.cashIn.amount,day.cashOut.amount,day.reversalDebits?.amount??0,day.reversalCredits?.amount??0])));
const externalEmpty=computed(()=>state.data.totals.cashIn.count===0&&state.data.totals.cashOut.count===0&&(state.data.totals.reversalDebits?.count??0)===0&&(state.data.totals.reversalCredits?.count??0)===0);
const chartScale=computed(()=>cashFlowChartScale(maximum.value));
const barHeight=amount=>cashFlowBarHeight(amount,chartScale.value.upper);
const dateLabel=date=>`${date.slice(8)}/${date.slice(5,7)}/${date.slice(0,4)}`;
const exportState=reactive(initialReportExportState());
const exportFilters=computed(()=>({month:month.value}));
const exportReady=computed(()=>permitted.value && !!state.data && !state.loading && !state.error && !state.stale && state.data.month===month.value && validReportExportFilters('cash-flow',exportFilters.value));
const exporter=createReportExportWorkspace({auth,router,state:exportState,report:'cash-flow',filters:()=>exportFilters.value,available:()=>exportReady.value});
watch(()=>[JSON.stringify(exportFilters.value),exportReady.value,auth.sessionEpoch,auth.isAuthenticated,auth.user?.id,auth.user?.role],()=>exporter.cancel(),{flush:'sync'});
onUnmounted(()=>exporter.dispose());
watch(month,()=>{void workspace.refresh(month.value);});
watch(()=>[auth.sessionEpoch,auth.isAuthenticated,auth.user?.id,auth.user?.role],()=>{workspace.reset();void workspace.refresh(month.value);},{flush:'sync'});
onMounted(()=>workspace.refresh(month.value));onUnmounted(workspace.dispose);
</script>
<style scoped>
.cash-flow-page { max-width:1100px; margin-inline:auto; min-width:0; display:grid; gap:16px; color:var(--color-text-primary); }
.report-header { display:flex; flex-wrap:wrap; align-items:start; justify-content:space-between; gap:16px; }
h1 { font-size:24px; font-weight:600; } h2 { font-size:15px; font-weight:600; } p { font-size:13px; line-height:1.6; color:var(--color-text-secondary); }
.report-toolbar { display:flex; align-items:end; flex-wrap:wrap; gap:8px; }
button { height:40px; padding:0 14px; border:1px solid var(--color-control-border); border-radius:5px; background:white; font-size:13px; }
button:focus-visible { border:2px solid var(--color-primary); padding-inline:13px; outline:none; box-shadow:none; } button:disabled { opacity:.5; cursor:not-allowed; }
.report-toolbar :deep(.month-trigger) { border-radius:5px; }
.report-toolbar :deep(.month-trigger:focus-visible) { border:2px solid var(--color-primary); padding-inline:11px; outline:none; box-shadow:none; }
.report-panel { min-width:0; border:1px solid var(--color-border); border-radius:8px; background:white; padding:20px; }
.report-kpis { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; }
.report-kpis strong { display:block; margin-block:8px; font-size:24px; font-weight:600; font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
.report-kpis h2 { color:var(--color-text-secondary); font-size:13px; font-weight:500; }
.report-internal { display:flex; flex-wrap:wrap; gap:8px 20px; align-items:center; padding-block:12px; }
.report-meta { font-size:12px; color:var(--color-text-muted); overflow-wrap:anywhere; }
.report-notice { background:var(--color-surface-muted); border:1px solid var(--color-border); border-radius:5px; padding:12px; font-size:13px; }
.report-error { color:var(--color-danger); background:#fef2f2; }
.chart-legend { display:flex; gap:16px; margin-block:8px; }.chart-legend span:first-child { color:#2563eb; }.chart-legend span:last-child { color:#64748b; }
svg { display:block; width:100%; height:auto; max-height:210px; }
.report-table-scroll { overflow-x:auto; margin-top:12px; }.report-table-scroll:focus-visible { outline:2px solid var(--color-primary); outline-offset:2px; }
table { width:100%; border-collapse:collapse; font-size:13px; } th,td { padding:10px 12px; border-bottom:1px solid var(--color-border); text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; } th:first-child { text-align:left; } thead { background:var(--color-canvas); } tbody th { font-weight:400; }
@media(max-width:767px) { .report-kpis { grid-template-columns:repeat(2,minmax(0,1fr)); }.report-panel { padding:16px; }.report-kpis strong { font-size:20px; } }

.report-export-button {display:inline-flex;align-items:center;justify-content:center;gap:8px;min-width:160px;white-space:nowrap;}
.report-export-button :deep(svg) {width:16px;height:16px;flex:none;}
</style>
