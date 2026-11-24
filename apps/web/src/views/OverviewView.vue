<template>
    <section class="space-y-5" :aria-busy="state.loading">
        <header class="flex flex-wrap items-start justify-between gap-3">
            <div>
                <h1 class="page-title">Overview</h1>
                <p class="page-description mt-1">Ringkasan keuangan ZHR Leather.</p>
                <p v-if="fullAccess && state.data" class="mt-2 text-xs text-slate-500">Snapshot: {{ formatWibDateTime(state.data.snapshotAt) }}. Saldo saat snapshot, bukan saldo historis bulan terpilih.</p>
            </div>
            <div v-if="auth.isAuthenticated" class="flex items-end gap-2">
                <label v-if="fullAccess" class="text-xs text-slate-600">Bulan aktivitas (WIB)
                    <input v-model="month" type="month" min="1000-01" max="9998-12" class="mt-1 block h-9 rounded-sm border border-slate-300 bg-white px-2 text-sm" />
                </label>
                <button type="button" :disabled="state.loading" class="h-9 rounded-sm border border-slate-300 bg-white px-4 text-sm disabled:opacity-50" @click="workspace.refresh(month)">Refresh</button>
            </div>
        </header>
        <p v-if="!auth.isAuthenticated" role="alert" class="rounded-sm border border-amber-200 bg-amber-50 p-4 text-sm">Sesi berakhir. Masuk kembali untuk melanjutkan.</p>
        <template v-else>
            <p v-if="state.loading" role="status" class="text-sm text-slate-500">Memuat Overview...</p>
            <div v-if="state.error" role="alert" class="rounded-sm border border-red-200 bg-red-50 p-4 text-sm text-red-800">
                {{ state.error }}
                <button type="button" :disabled="state.loading" class="ml-2 font-medium underline" @click="workspace.refresh(month)">Retry</button>
            </div>
            <p v-if="state.stale" role="status" class="rounded-sm border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Data lama: refresh gagal. {{ state.data ? `Aktivitas yang ditampilkan tetap bulan ${state.data.month}.` : 'Riwayat terakhir mungkin belum terbaru.' }}</p>
            <template v-if="fullAccess && state.data">
                <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    <div v-for="card in cards" :key="card.title" class="card p-5">
                        <p class="text-[13px] text-slate-500">{{ card.title }}</p>
                        <p class="mt-3 text-[26px] font-semibold text-slate-800">{{ formatRupiah(card.amount) }}</p>
                        <p class="mt-2 text-xs text-slate-500">{{ card.note }}</p>
                    </div>
                </div>
                <div class="grid grid-cols-1 gap-4 xl:grid-cols-2">
                    <section class="card p-5">
                        <h2 class="section-title">Balance by Physical Account</h2>
                        <p class="mt-1 text-xs text-slate-500">Termasuk rekening INACTIVE; setiap saldo dihitung sekali.</p>
                        <p v-if="!state.data.physicalAccounts.length" class="py-8 text-sm text-slate-500">Belum ada Physical Account.</p>
                        <ul v-else class="mt-4 divide-y divide-slate-100">
                            <li v-for="account in state.data.physicalAccounts" :key="account.accountId" class="flex justify-between gap-3 py-3 text-sm">
                                <span>{{ account.code }} — {{ account.name }}<span class="ml-2 text-xs text-slate-500">{{ account.status }}</span></span>
                                <strong class="whitespace-nowrap font-medium">{{ formatRupiah(account.balance) }}</strong>
                            </li>
                        </ul>
                    </section>
                    <section class="card p-5">
                        <h2 class="section-title">Allocation Distribution</h2>
                        <p class="mt-1 text-xs text-slate-500">Saldo LEAF aktual, bukan persentase policy. GROUP adalah rollup dan tidak ditambahkan lagi ke total.</p>
                        <p v-if="!state.data.allocationLeaves.length" class="py-8 text-sm text-slate-500">Belum ada Allocation LEAF.</p>
                        <ul v-else class="mt-4 space-y-4">
                            <li v-for="leaf in state.data.allocationLeaves" :key="leaf.allocationId" class="text-sm">
                                <div class="flex justify-between gap-3"><span>{{ leaf.path.map(p => p.name).join(' / ') }} <span class="text-xs text-slate-500">{{ leaf.status }}</span></span><strong class="whitespace-nowrap font-medium">{{ formatRupiah(leaf.balance) }}</strong></div>
                                <div class="mt-2 h-1.5 bg-slate-100" aria-hidden="true"><div class="h-full bg-slate-600" :style="{ width: barWidth(leaf.balance, state.data.allocationTotal) }"></div></div>
                            </li>
                        </ul>
                        <details v-if="state.data.allocationGroups.length" class="mt-5 border-t border-slate-200 pt-3 text-sm"><summary class="cursor-pointer font-medium">GROUP rollups</summary>
                            <ul class="mt-2 space-y-2"><li v-for="group in state.data.allocationGroups" :key="group.allocationId" class="flex justify-between gap-3"><span>{{ group.path.map(p => p.name).join(' / ') }} <span class="text-xs text-slate-500">{{ group.status }}</span></span><span>{{ formatRupiah(group.balance) }}</span></li></ul>
                        </details>
                    </section>
                </div>
                <section class="card p-5">
                    <h2 class="section-title">Transaction Activity — {{ state.data.month }} (WIB)</h2>
                    <p class="mt-1 text-xs text-slate-500">Berdasarkan postedAt. Transfer internal tidak dihitung sebagai dana masuk/keluar eksternal.</p>
                    <div class="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><div v-for="row in state.data.activity" :key="row.type"><p class="text-sm font-medium">{{ transactionTypeLabel(row.type) }}</p><p class="mt-1 text-sm">{{ row.count }} transaksi · {{ formatRupiah(row.amount) }}</p></div></div>
                    <p class="mt-4 border-t border-slate-200 pt-3 text-sm">Net external movement (Cash In − Cash Out): <strong>{{ formatRupiah(state.data.netExternalMovement) }}</strong></p>
                </section>
            </template>
            <p v-if="viewer" class="text-sm text-slate-500">Akses VIEWER: transaksi terbaru saja. Ringkasan saldo dan agregat dibatasi untuk ADMIN/FINANCE.</p>
            <section v-if="state.loaded" class="card overflow-hidden">
                <div class="flex items-center justify-between gap-3 border-b border-slate-200 p-5"><h2 class="section-title">Recent Transactions</h2><RouterLink :to="{ name:'financial-transactions' }" class="text-sm font-medium text-blue-700">Transaction History</RouterLink></div>
                <p class="px-5 pt-3 text-xs text-slate-500">10 transaksi POSTED terbaru, independen dari bulan aktivitas.</p>
                <p v-if="!state.recent.length" class="p-5 text-sm text-slate-500">Belum ada transaksi POSTED.</p>
                <div v-else class="overflow-x-auto"><table class="w-full text-left text-sm"><thead class="bg-slate-50 text-xs text-slate-500"><tr><th class="px-5 py-3">Posted (WIB)</th><th class="px-5 py-3">Transaksi</th><th class="px-5 py-3">Jenis</th><th class="px-5 py-3 text-right">Amount</th></tr></thead><tbody class="divide-y divide-slate-100"><tr v-for="transaction in state.recent" :key="transaction.id"><td class="whitespace-nowrap px-5 py-3">{{ formatWibDateTime(transaction.postedAt) }}</td><td class="px-5 py-3"><RouterLink :to="{name:'financial-transaction-detail',params:{id:transaction.id}}" class="font-medium text-blue-700">{{ transaction.transactionNo }}</RouterLink><span class="ml-2 text-xs text-slate-500">POSTED</span></td><td class="px-5 py-3">{{ transactionTypeLabel(transaction.type) }}</td><td class="whitespace-nowrap px-5 py-3 text-right">{{ formatRupiah(transaction.amount) }}</td></tr></tbody></table></div>
            </section>
        </template>
    </section>
</template>
<script setup>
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
    {title:'Cash In',amount:state.data.activity.find(r=>r.type==='CASH_IN').amount,note:`Dana masuk · ${state.data.month} WIB`},
    {title:'Cash Out',amount:state.data.activity.find(r=>r.type==='CASH_OUT').amount,note:`Dana keluar · ${state.data.month} WIB`}
]:[]);
// Presentation-only bar; no displayed/posted monetary values derive from this ratio.
const barWidth=(amount,total)=>total===0?'0%':`${Number(BigInt(amount)*10000n/BigInt(total))/100}%`;
watch(month,()=>{void workspace.refresh(month.value);});
watch(()=>`${auth.isAuthenticated}:${auth.sessionEpoch}:${auth.user?.id}:${auth.user?.role}`,()=>{workspace.reset();void workspace.refresh(month.value);},{flush:'sync'});
onMounted(()=>{void workspace.refresh(month.value);});
onUnmounted(()=>workspace.dispose());
</script>
