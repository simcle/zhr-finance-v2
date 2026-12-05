
<template>
    <section class="history-pilot space-y-5">
        <!-- Page heading -->
        <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
                <h1
                    class="text-[22px] font-semibold tracking-tight text-slate-900"
                >
                    Financial Transactions
                </h1>

                <p class="mt-1 text-sm text-slate-500">
                    Riwayat penerimaan, pengeluaran, transfer,
                    dan reallocation yang telah dicatat.
                </p>
            </div>

            <span
                class="rounded-sm border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-500"
            >
                Read-only
            </span>
        </div>

        <!-- Filters -->
        <div
            class="history-filters rounded-sm border border-slate-200 bg-white p-4"
        >
            <div
                class="history-filter-grid"
            >
                <AppSelect
                    :model-value="typeFilter"
                    label="Transaction Type"
                    :options="typeOptions"
                    :disabled="loading"
                    @update:model-value="setTypeFilter"
                />

                <AppSelect
                    :model-value="statusFilter"
                    label="Status"
                    :options="statusOptions"
                    :disabled="loading"
                    @update:model-value="setStatusFilter"
                />

                <AppDatePicker id="transaction-posted-from" v-model="draftFromDate" label="Posting From (WIB)" :disabled="loading" :invalid="!!periodError" :reset-key="dateResetKey" :max-date="wibToday()" @validity-change="fromDateValid = $event" />
                <AppDatePicker id="transaction-posted-to" v-model="draftToDate" label="Posting To (WIB)" :disabled="loading" :invalid="!!periodError" :reset-key="dateResetKey" :max-date="wibToday()" @validity-change="toDateValid = $event" />

                <div class="history-filter-actions flex flex-wrap items-end gap-2">
                    <button
                        type="button"
                        :disabled="loading || !fromDateValid || !toDateValid"
                        class="flex h-10 items-center gap-2 rounded-sm bg-slate-900 px-4 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
                        @click="applyPeriod"
                    >
                        <Filter :size="15" />
                        Apply
                    </button>

                    <button
                        type="button"
                        :disabled="loading"
                        class="flex h-10 items-center gap-2 rounded-sm border border-slate-300 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                        @click="resetFilters(); dateResetKey++"
                    >
                        Reset
                    </button>
                </div>
            </div>

            <p class="mt-3 text-xs text-slate-500">
                Periode menggunakan waktu posting transaksi
                (postedAt) dalam zona WIB.
                Perubahan tanggal diterapkan setelah menekan Apply.
            </p>
        </div>

        <div v-if="typeFilter !== 'ALL' || statusFilter !== 'ALL' || appliedPeriod.postedFrom || appliedPeriod.postedTo" class="history-active-filters" role="status" aria-label="Filter aktif">
            <span class="font-medium">Filter aktif</span>
            <span v-if="typeFilter !== 'ALL'">{{ transactionTypeLabel(typeFilter) }}</span>
            <span v-if="statusFilter !== 'ALL'">{{ statusFilter }}</span>
            <span v-if="appliedPeriod.postedFrom || appliedPeriod.postedTo">Periode posting (WIB)</span>
        </div>

        <!-- Date validation -->
        <div
            v-if="periodError"
            role="alert"
            class="flex items-start gap-2 rounded-sm border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800"
        >
            <AlertCircle
                :size="17"
                class="mt-0.5 shrink-0"
            />

            <span>{{ periodError }}</span>
        </div>

        <!-- API error -->
        <div
            v-if="errorMessage"
            role="alert"
            class="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-red-200 bg-red-50 px-4 py-3"
        >
            <div class="flex items-center gap-2 text-sm text-red-700">
                <AlertCircle :size="17" />

                <span>{{ errorMessage }}</span>
            </div>

            <button
                type="button"
                :disabled="loading"
                class="rounded-sm border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                @click="reload"
            >
                Coba lagi
            </button>
        </div>

        <!-- Transactions table -->
        <div
            class="history-directory overflow-hidden rounded-sm border border-slate-200 bg-white"
        >
            <div
                class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3"
            >
                <div>
                    <h2 class="text-sm font-semibold text-slate-800">
                        Transaction History
                    </h2>

                    <p class="mt-1 text-xs text-slate-500">
                        {{
                            loading
                                ? 'Memuat transaksi...'
                                : `${items.length} transaksi pada halaman ini`
                        }}
                    </p>
                </div>

                <button
                    type="button"
                    :disabled="loading"
                    class="flex h-9 items-center gap-2 rounded-sm border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                    @click="reload"
                >
                    <RefreshCw :size="15" />
                    Refresh
                </button>
            </div>

            <div
                class="history-table-scroll overflow-x-auto"
                role="region" aria-label="Tabel riwayat transaksi" tabindex="0"
                :aria-busy="loading"
            >
                <table
                    class="w-full min-w-[800px] border-collapse text-left"
                >
                    <thead class="bg-slate-50">
                        <tr
                            class="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-500"
                        >
                            <th class="px-4 py-3">
                                Transaction No.
                            </th>

                            <th class="px-4 py-3">
                                Type
                            </th>

                            <th class="px-4 py-3 text-right">
                                Amount
                            </th>

                            <th class="px-4 py-3">
                                Transaction Date
                            </th>

                            <th class="px-4 py-3">
                                Posted At
                            </th>

                            <th class="px-4 py-3">
                                Status
                            </th>
                        </tr>
                    </thead>

                    <tbody class="divide-y divide-slate-100">
                        <!-- Loading -->
                        <tr v-if="loading">
                            <td
                                colspan="6"
                                class="px-4 py-10 text-center"
                            >
                                <div
                                    class="flex items-center justify-center gap-2 text-sm text-slate-500"
                                >
                                    <LoaderCircle
                                        :size="18"
                                        class="animate-spin"
                                    />

                                    Mengambil data transaksi...
                                </div>
                            </td>
                        </tr>

                        <!-- Error -->
                        <tr v-else-if="errorMessage">
                            <td
                                colspan="6"
                                class="px-4 py-10 text-center text-sm text-slate-500"
                            >
                                Data transaksi tidak dapat ditampilkan.
                            </td>
                        </tr>

                        <!-- Empty -->
                        <tr v-else-if="items.length === 0">
                            <td
                                colspan="6"
                                class="px-4 py-10 text-center"
                            >
                                <div
                                    class="flex flex-col items-center gap-3"
                                >
                                    <SearchX
                                        :size="28"
                                        class="text-slate-400"
                                    />

                                    <div>
                                        <div
                                            class="text-sm font-medium text-slate-700"
                                        >
                                            Belum ada transaksi
                                        </div>

                                        <div
                                            class="mt-1 text-xs text-slate-500"
                                        >
                                            Tidak ditemukan transaksi
                                            yang sesuai dengan filter.
                                        </div>
                                    </div>
                                </div>
                            </td>
                        </tr>

                        <!-- Data -->
                        <template v-else>
                            <tr
                                v-for="transaction in items"
                                :key="transaction.id"
                                class="hover:bg-slate-50"
                            >
                                <td class="px-4 py-3">

                                    <RouterLink
                                        :to="{
                                            name: 'financial-transaction-detail',
                                            params: {
                                                id: transaction.id
                                            }
                                        }"
                                        class="history-identity inline-block break-all font-mono text-xs font-semibold text-blue-700 hover:text-blue-900 hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                                        :title="transaction.transactionNo"
                                    >
                                        {{ transaction.transactionNo }}
                                    </RouterLink>


                                    <div
                                        v-if="transaction.description"
                                        class="mt-1 max-w-[270px] truncate text-xs text-slate-500"
                                        :title="transaction.description"
                                    >
                                        {{ transaction.description }}
                                    </div>
                                </td>

                                <td class="px-4 py-3">
                                    <span
                                        class="text-xs font-medium text-slate-700"
                                    >
                                        {{
                                            transaction.correctionTransactionId ? (transaction.type==='CASH_OUT'?'Replacement Cash Out':'Replacement Cash In') : transactionTypeLabel(
                                                transaction.type
                                            )
                                        }}
                                    </span>
                                </td>

                                <td
                                    class="px-4 py-3 text-right text-sm font-semibold tabular-nums text-slate-800"
                                >
                                    {{ formatRupiah(transaction.amount) }}
                                </td>

                                <td
                                    class="px-4 py-3 whitespace-nowrap text-xs text-slate-600"
                                >
                                    {{
                                        formatWibDateTime(
                                            transaction.transactionAt
                                        )
                                    }}
                                </td>

                                <td
                                    class="px-4 py-3 whitespace-nowrap text-xs text-slate-600"
                                >
                                    {{
                                        formatWibDateTime(
                                            transaction.postedAt
                                        )
                                    }}
                                </td>

                                <td class="px-4 py-3">
                                    <span
                                        class="history-status inline-flex rounded-sm border px-2 py-1 text-[11px] font-medium"
                                        :class="
                                            transaction.status === 'POSTED'
                                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                                : 'border-slate-200 bg-slate-100 text-slate-600'
                                        "
                                    >
                                        {{ transaction.status }}
                                    </span>
                                    <span v-if="transaction.resolutionState && transaction.resolutionState !== 'NONE'" class="ml-2 text-xs text-slate-600">{{ transaction.resolutionState }}</span>
                                </td>
                            </tr>
                        </template>
                    </tbody>
                </table>
            </div>

            <!-- Pagination -->
            <div
                class="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-4 py-3"
            >
                <div class="text-xs text-slate-500">
                    Page {{ page + 1 }}
                    · {{ TRANSACTION_PAGE_SIZE }} transaksi per halaman
                </div>

                <div class="flex items-center gap-2">
                    <button
                        type="button"
                        :disabled="loading || page === 0"
                        class="flex h-9 items-center gap-1 rounded-sm border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                        @click="previousPage"
                    >
                        <ChevronLeft :size="15" />
                        Previous
                    </button>

                    <button
                        type="button"
                        :disabled="loading || !hasNext"
                        class="flex h-9 items-center gap-1 rounded-sm border border-slate-300 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                        @click="nextPage"
                    >
                        Next
                        <ChevronRight :size="15" />
                    </button>
                </div>
            </div>
        </div>
    </section>
</template>

<script setup>
import {
    ref,
    watch
} from 'vue';

import {
    RouterLink,
    useRoute,
    useRouter
} from 'vue-router';

import {
    READ_TRANSACTION_TYPE,
    TRANSACTION_STATUS
} from '@zhr-finance/contracts';

import {
    AlertCircle,
    ChevronLeft,
    ChevronRight,
    Filter,
    LoaderCircle,
    RefreshCw,
    SearchX
} from 'lucide-vue-next';

import AppSelect from '../components/ui/AppSelect.vue';
import AppDatePicker from '../components/ui/AppDatePicker.vue';

import {
    useAuthStore
} from '../stores/auth.js';

import {
    ApiError
} from '../services/api.js';

import {
    TRANSACTION_PAGE_SIZE,
    listFinancialTransactions
} from '../services/financial-transactions.js';

import {
    formatRupiah
} from '../utils/money.js';

import {
    formatWibDateTime,
    transactionTypeLabel,
    postedDateRangeFromWib
} from '../utils/transaction-history.js';

const router = useRouter();
const route = useRoute();
const auth = useAuthStore();

const typeOptions = [
    {
        value: 'ALL',
        label: 'All Types'
    },
    ...Object.values(READ_TRANSACTION_TYPE).map(
        (value) => ({
            value,
            label: transactionTypeLabel(value)
        })
    )
];

const statusOptions = [
    {
        value: 'ALL',
        label: 'All Statuses'
    },
    ...Object.values(TRANSACTION_STATUS).map(
        (value) => ({
            value,
            label: value
        })
    )
];

const typeFilter = ref('ALL');
const statusFilter = ref('ALL');

const wibToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const fromDateValid = ref(true), toDateValid = ref(true), dateResetKey = ref(0);
const draftFromDate = ref('');
const draftToDate = ref('');

const appliedPeriod = ref({
    postedFrom: undefined,
    postedTo: undefined
});

const page = ref(0);
const reloadKey = ref(0);

const items = ref([]);
const hasNext = ref(false);
const loading = ref(false);

const errorMessage = ref('');
const periodError = ref('');

function setTypeFilter(value) {
    if (typeFilter.value === value) {
        return;
    }

    typeFilter.value = value;
    page.value = 0;
}

function setStatusFilter(value) {
    if (statusFilter.value === value) {
        return;
    }

    statusFilter.value = value;
    page.value = 0;
}

function applyPeriod() {
    periodError.value = '';

    try {
        const range = postedDateRangeFromWib({
            fromDate: draftFromDate.value,
            toDate: draftToDate.value
        });

        appliedPeriod.value = range;
        page.value = 0;
        reloadKey.value += 1;
    } catch {
        periodError.value =
            'Periode tidak valid. Pastikan tanggal awal tidak melebihi tanggal akhir.';
    }
}

function resetFilters() {
    typeFilter.value = 'ALL';
    statusFilter.value = 'ALL';

    draftFromDate.value = '';
    draftToDate.value = '';

    appliedPeriod.value = {
        postedFrom: undefined,
        postedTo: undefined
    };

    periodError.value = '';
    page.value = 0;
    reloadKey.value += 1;
}

function reload() {
    reloadKey.value += 1;
}

function previousPage() {
    if (!loading.value && page.value > 0) {
        page.value -= 1;
    }
}

function nextPage() {
    if (!loading.value && hasNext.value) {
        page.value += 1;
    }
}

watch(
    [
        typeFilter,
        statusFilter,
        appliedPeriod,
        page,
        reloadKey
    ],
    async (_values, _previous, onCleanup) => {
        let current = true;

        onCleanup(() => {
            current = false;
        });

        loading.value = true;
        errorMessage.value = '';

        items.value = [];
        hasNext.value = false;

        try {
            const result = await listFinancialTransactions({
                type: typeFilter.value,
                status: statusFilter.value,

                postedFrom:
                    appliedPeriod.value.postedFrom,

                postedTo:
                    appliedPeriod.value.postedTo,

                page: page.value
            });

            if (!current) {
                return;
            }

            items.value = result.items;
            hasNext.value = result.hasNext;
        } catch (error) {
            if (!current) {
                return;
            }

            if (
                error instanceof ApiError &&
                error.status === 401
            ) {
                auth.invalidateSession();

                await router.replace({
                    name: 'login',
                    query: {
                        redirect: route.fullPath
                    }
                });

                return;
            }

            if (
                error instanceof ApiError &&
                error.status === 403
            ) {
                errorMessage.value =
                    'Akun Anda tidak memiliki izin untuk membaca riwayat transaksi.';
            } else if (
                error instanceof ApiError &&
                error.code === 'INVALID_RESPONSE'
            ) {
                errorMessage.value =
                    'Data transaksi dari server tidak valid.';
            } else {
                errorMessage.value =
                    'Gagal mengambil riwayat transaksi. Periksa koneksi backend.';
            }
        } finally {
            if (current) {
                loading.value = false;
            }
        }
    },
    {
        immediate: true
    }
);
</script>

<style scoped>
.history-pilot { --app-select-radius: 5px; --app-select-option-padding: 8px; --app-select-label-gap: 6px; --app-select-menu-shadow: 0 4px 12px #0f172a0d; min-width: 0; color: var(--color-text-primary); }
.history-pilot h1 { font-size: var(--page-title-size); }
.history-pilot > div { border-radius: 8px; }
.history-filters { padding: var(--space-4); }
.history-filter-grid { display: grid; gap: var(--space-4); align-items: end; }
.history-pilot button { border-radius: 5px; min-height: 36px; }
.history-pilot button.h-10, .history-pilot input { height: var(--control-height); }
.history-pilot input { border-radius: 5px; box-shadow: none; }
.history-pilot input:focus:not(:disabled), .history-pilot :deep(.app-select-trigger:focus:not(:disabled)) { border: 2px solid var(--color-primary); outline: none; box-shadow: none; padding-inline: calc(var(--space-3) - 1px); }
.history-pilot :is(button, a, [tabindex]):focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.history-pilot button:disabled { opacity: .5; }
.history-pilot .history-active-filters { display: flex; flex-wrap: wrap; gap: var(--space-2); color: var(--color-text-secondary); font-size: var(--label-size); }
.history-active-filters > span:not(:first-child) { border: 1px solid var(--color-border); border-radius: 4px; padding: 2px var(--space-2); background: var(--color-surface); }
.history-active-filters > span:first-child { align-self: center; }
.history-directory table { table-layout: fixed; }
.history-directory th { text-transform: none; letter-spacing: normal; font-size: var(--label-size); font-weight: 500; color: var(--color-text-secondary); }
.history-directory th:first-child { width: 28%; }
.history-directory th:nth-child(2) { width: 15%; }
.history-directory th:nth-child(3) { width: 15%; }
.history-directory th:nth-child(4), .history-directory th:nth-child(5) { width: 16%; }
.history-directory th:last-child { width: 10%; }
.history-directory td { vertical-align: middle; overflow-wrap: anywhere; }
.history-directory td:nth-child(3) { white-space: nowrap; }
.history-directory td:nth-child(4), .history-directory td:nth-child(5) { white-space: normal; line-height: 1.6; }
.history-identity { max-width: 100%; font-weight: 500; line-height: 1.6; }
.history-directory .history-status { border-radius: 4px; padding-block: 2px; font-size: var(--label-size); }
.history-directory tbody tr:focus-within { background: var(--color-canvas); }
@media (min-width: 640px) { .history-filter-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } .history-filters { padding: var(--space-5); } .history-filter-actions { grid-column: 1 / -1; justify-content: flex-end; } }
@media (min-width: 1024px) { .history-filter-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }
@media (min-width: 1440px) { .history-filter-grid { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) 165px 165px auto; } .history-filter-actions { grid-column: auto; } }
@media (prefers-reduced-motion: reduce) { .history-pilot .animate-spin { animation: none; } }
</style>
