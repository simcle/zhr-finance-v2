
<template>
    <section class="detail-pilot space-y-5">
        <div>
            <RouterLink
                :to="{ name: 'financial-transactions' }"
                class="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900"
            >
                <ArrowLeft :size="16" />
                Back to Transaction History
            </RouterLink>
        </div>

        <div class="flex flex-wrap items-start justify-between gap-3">
            <div>
                <h1 class="text-[22px] font-semibold tracking-tight text-slate-900">
                    Transaction Detail
                </h1>

                <p class="mt-1 text-sm text-slate-500">
                    Detail transaksi dan pergerakan saldo historis.
                </p>
            </div>

            <div class="flex items-center gap-2">
                <span
                    class="rounded-sm border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-500"
                >
                    Immutable records
                </span>

                <button
                    type="button"
                    :disabled="loading"
                    class="inline-flex h-9 items-center gap-2 rounded-sm border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                    @click="refresh"
                >
                    <RefreshCw :size="15" />
                    Refresh
                </button>
            </div>
        </div>

        <CashInRevisionActions
            :transaction="transaction"
            :available="revisionAvailable"
            :account-label="accountLabel(transaction?.accountId)"
            @committed="refresh"
            @unavailable="revisionAvailable = false"
        />
        <CashOutRevisionActions
            :transaction="transaction"
            :available="cashOutRevisionAvailable"
            :account-label="accountLabel(transaction?.accountId)"
            @committed="refresh"
            @refresh="refresh"
            @unavailable="cashOutRevisionAvailable = false"
        />

        <div
            v-if="loading"
            role="status"
            aria-live="polite"
            class="flex items-center justify-center gap-2 rounded-sm border border-slate-200 bg-white px-5 py-10 text-sm text-slate-500"
        >
            <LoaderCircle
                :size="18"
                class="animate-spin"
            />
            Mengambil detail transaksi...
        </div>

        <div
            v-else-if="errorMessage"
            role="alert"
            class="rounded-sm border border-red-200 bg-red-50 p-5"
        >
            <div class="flex items-start gap-3">
                <AlertCircle
                    :size="19"
                    class="mt-0.5 shrink-0 text-red-600"
                />

                <div class="min-w-0 flex-1">
                    <div class="text-sm font-semibold text-red-800">
                        Detail transaksi tidak tersedia
                    </div>

                    <p class="mt-1 text-sm text-red-700">
                        {{ errorMessage }}
                    </p>

                    <button
                        type="button"
                        class="mt-4 rounded-sm border border-red-300 bg-white px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-100"
                        @click="refresh"
                    >
                        Coba lagi
                    </button>
                </div>
            </div>
        </div>

        <template v-else-if="transaction && ledger">
            <!-- Transaction overview -->
            <div class="detail-summary rounded-sm border border-slate-200 bg-white">
                <div class="border-b border-slate-200 px-4 py-3">
                    <h2 class="text-sm font-semibold text-slate-800">
                        Transaction Information
                    </h2>
                    <p class="mt-1 text-xs text-slate-500">
                        Informasi transaksi berdasarkan catatan backend.
                    </p>
                </div>

                <div class="detail-summary-grid grid gap-x-6 gap-y-4 p-5 md:grid-cols-2 xl:grid-cols-3">
                    <div class="min-w-0">
                        <div class="text-xs text-slate-500">
                            Transaction Number
                        </div>

                        <div class="mt-1 break-all font-mono text-sm font-semibold text-slate-900">
                            {{ transaction.transactionNo }}
                        </div>
                    </div>

                    <div>
                        <div class="text-xs text-slate-500">
                            Transaction Type
                        </div>

                        <div class="mt-1 text-sm font-medium text-slate-800">
                            {{ transaction.correctionTransactionId ? (transaction.type==='CASH_OUT'?'Replacement Cash Out':'Replacement Cash In') : transactionTypeLabel(transaction.type) }}
                        </div>
                    </div>

                    <div>
                        <div class="text-xs text-slate-500">
                            Status
                        </div>

                        <div class="mt-1">
                            <span
                                class="detail-badge inline-flex rounded-sm border px-2 py-1 text-[11px] font-medium"
                                :class="
                                    transaction.status === 'POSTED'
                                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                        : 'border-slate-200 bg-slate-100 text-slate-600'
                                "
                            >
                                {{ transaction.status }}
                            </span>
                            <span v-if="transaction.resolutionState" class="ml-2 text-xs text-slate-600">{{ transaction.resolutionState }}</span>
                        </div>
                    </div>

                    <div>
                        <div class="text-xs text-slate-500">
                            Amount
                        </div>

                        <div class="detail-amount mt-1 text-xl font-semibold tabular-nums text-slate-900">
                            {{ formatRupiah(transaction.amount) }}
                        </div>
                    </div>

                    <div>
                        <div class="text-xs text-slate-500">
                            Effective Transaction Date
                        </div>

                        <div class="mt-1 text-sm font-medium text-slate-800">
                            {{ formatWibDateTime(transaction.transactionAt) }}
                        </div>
                    </div>

                    <div>
                        <div class="text-xs text-slate-500">
                            Posted At
                        </div>

                        <div class="mt-1 text-sm font-medium text-slate-800">
                            {{ formatWibDateTime(transaction.postedAt) }}
                        </div>
                    </div>

                    <div v-if="transaction.description" class="min-w-0 md:col-span-2 xl:col-span-3">
                        <div class="text-xs text-slate-500">
                            Description
                        </div>

                        <div class="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">
                            {{ transaction.description || '—' }}
                        </div>
                    </div>
                </div>
            </div>

            <section v-if="relatedLinks.length || transaction.reason" class="detail-references border border-slate-200 bg-white p-5">
                <h2 class="text-sm font-semibold">Cash In Revision</h2>
                <p v-if="transaction.reason" class="mt-2 text-sm text-slate-600">{{ transaction.reason }}</p>
                <p v-if="transaction.postedBy" class="mt-2 text-xs text-slate-500">Actor: {{ transaction.postedBy }}</p>
                <p v-if="transaction.historicalPolicy" class="mt-2 text-xs text-slate-500">Historical policy: {{ transaction.historicalPolicy.name }} · v{{ transaction.historicalPolicy.version }}</p>
                <div v-for="link in relatedLinks" :key="link.label" class="mt-2 min-w-0 text-sm">
                    <span class="text-slate-500">{{ link.label }}: </span><RouterLink :to="{name:'financial-transaction-detail',params:{id:link.id}}" class="break-all text-blue-600 underline">{{ link.id }}</RouterLink>
                </div>
            </section>
            <!-- Transaction references -->
            <div class="detail-references rounded-sm border border-slate-200 bg-white">
                <div class="border-b border-slate-200 px-4 py-3">
                    <h2 class="text-sm font-semibold text-slate-800">
                        Transaction References
                    </h2>

                    <p class="mt-1 text-xs text-slate-500">
                        Referensi rekening, alokasi, atau kebijakan sesuai jenis transaksi. Nama rekening adalah metadata saat ini; ID historis tetap ditampilkan.
                    </p>
                </div>

                <div class="detail-reference-grid grid gap-x-6 gap-y-4 p-5 md:grid-cols-2">
                    <div
                        v-for="field in referenceFields"
                        :key="field.label"
                        class="min-w-0"
                    >
                        <div class="text-xs text-slate-500">
                            {{ field.label }}
                        </div>

                        <p v-if="isAccountReference(field) && accountLabel(field.value)" class="mt-1 text-sm font-medium text-slate-800">{{ accountLabel(field.value) }}</p>
                        <div class="mt-1 break-all font-mono text-xs font-medium text-slate-800">
                            {{ field.value ?? '—' }}
                        </div>
                    </div>

                    <div class="min-w-0 md:col-span-2">
                        <div class="text-xs text-slate-500">
                            Transaction ID
                        </div>

                        <div class="mt-1 break-all font-mono text-xs text-slate-800">
                            {{ transaction.id }}
                        </div>
                    </div>
                </div>
            </div>

            <!-- Physical ledger -->
            <div class="detail-ledger overflow-hidden rounded-sm border border-slate-200 bg-white">
                <div class="border-b border-slate-200 px-4 py-3">
                    <h2 class="text-sm font-semibold text-slate-800">
                        Physical Ledger
                    </h2>

                    <p class="mt-1 text-xs text-slate-500">
                        {{ ledger.physicalLedger.length }} pergerakan rekening fisik
                    </p>
                </div>

                <div class="detail-ledger-scroll overflow-x-auto" tabindex="0" role="region" aria-label="Physical Ledger">
                    <table class="w-full min-w-[960px] border-collapse text-left">
                        <thead class="bg-slate-50">
                            <tr class="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                                <th scope="col" class="px-4 py-3">Entry</th>
                                <th scope="col" class="px-4 py-3">Account ID</th>
                                <th scope="col" class="px-4 py-3">Direction</th>
                                <th scope="col" class="px-4 py-3 text-right">Amount</th>
                                <th scope="col" class="px-4 py-3 text-right">Balance Before</th>
                                <th scope="col" class="px-4 py-3 text-right">Balance After</th>
                                <th scope="col" class="px-4 py-3 text-right">Sequence</th>
                                <th scope="col" class="px-4 py-3">Created At</th>
                            </tr>
                        </thead>

                        <tbody class="divide-y divide-slate-100">
                            <tr v-if="ledger.physicalLedger.length === 0">
                                <td
                                    colspan="8"
                                    class="px-5 py-10 text-center text-sm text-slate-500"
                                >
                                    Tidak ada pergerakan Physical Ledger.
                                </td>
                            </tr>

                            <tr
                                v-for="entry in ledger.physicalLedger"
                                :key="entry.id"
                                class="hover:bg-slate-50"
                            >
                                <td class="px-4 py-3 text-xs text-slate-600">
                                    {{ entry.entryNo }}
                                </td>

                                <td class="px-4 py-3 font-mono text-xs text-slate-700">
                                    <p v-if="accountLabel(entry.accountId)" class="mb-1 font-sans text-sm font-medium text-slate-800">{{ accountLabel(entry.accountId) }}</p>
                                    {{ entry.accountId }}
                                </td>

                                <td class="px-4 py-3">
                                    <span
                                        class="detail-badge inline-flex rounded-sm border px-2 py-1 text-[11px] font-medium"
                                        :class="
                                            entry.direction === 'IN'
                                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                                : 'border-red-200 bg-red-50 text-red-700'
                                        "
                                    >
                                        {{ entry.direction }}
                                    </span>
                                </td>

                                <td class="px-4 py-3 text-right text-xs font-medium tabular-nums">
                                    {{ formatRupiah(entry.amount) }}
                                </td>

                                <td class="px-4 py-3 text-right text-xs tabular-nums text-slate-600">
                                    {{ formatRupiah(entry.balanceBefore) }}
                                </td>

                                <td class="px-4 py-3 text-right text-xs font-semibold tabular-nums text-slate-800">
                                    {{ formatRupiah(entry.balanceAfter) }}
                                </td>

                                <td class="px-4 py-3 text-right text-xs text-slate-600">
                                    {{ entry.sequence }}
                                </td>

                                <td class="whitespace-nowrap px-4 py-3 text-xs text-slate-600">
                                    {{ formatWibDateTime(entry.createdAt) }}
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>

            <!-- Allocation ledger -->
            <div class="detail-ledger overflow-hidden rounded-sm border border-slate-200 bg-white">
                <div class="border-b border-slate-200 px-4 py-3">
                    <h2 class="text-sm font-semibold text-slate-800">
                        Allocation Ledger
                    </h2>

                    <p class="mt-1 text-xs text-slate-500">
                        {{ ledger.allocationLedger.length }} pergerakan alokasi
                    </p>
                </div>

                <p v-if="ledger.allocationLedger.length === 0" role="status" class="detail-empty px-5 py-4 text-sm text-slate-600">{{ transaction.type === 'BOOK_TRANSFER' ? 'Book Transfer tidak memengaruhi Allocation Ledger.' : 'Tidak ada pergerakan Allocation Ledger.' }}</p>
                <div v-else class="detail-ledger-scroll overflow-x-auto" tabindex="0" role="region" aria-label="Allocation Ledger">
                    <table class="w-full min-w-[960px] border-collapse text-left">
                        <thead class="bg-slate-50">
                            <tr class="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                                <th scope="col" class="px-4 py-3">Entry</th>
                                <th scope="col" class="px-4 py-3">Allocation LEAF ID</th>
                                <th scope="col" class="px-4 py-3">Direction</th>
                                <th scope="col" class="px-4 py-3 text-right">Amount</th>
                                <th scope="col" class="px-4 py-3 text-right">Balance Before</th>
                                <th scope="col" class="px-4 py-3 text-right">Balance After</th>
                                <th scope="col" class="px-4 py-3 text-right">Sequence</th>
                                <th scope="col" class="px-4 py-3">Created At</th>
                            </tr>
                        </thead>

                        <tbody class="divide-y divide-slate-100">
                            <tr
                                v-for="entry in ledger.allocationLedger"
                                :key="entry.id"
                                class="hover:bg-slate-50"
                            >
                                <td class="px-4 py-3 text-xs text-slate-600">
                                    {{ entry.entryNo }}
                                </td>

                                <td class="px-4 py-3 font-mono text-xs text-slate-700">
                                    {{ entry.allocationId }}
                                </td>

                                <td class="px-4 py-3">
                                    <span
                                        class="detail-badge inline-flex rounded-sm border px-2 py-1 text-[11px] font-medium"
                                        :class="
                                            entry.direction === 'IN'
                                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                                : 'border-red-200 bg-red-50 text-red-700'
                                        "
                                    >
                                        {{ entry.direction }}
                                    </span>
                                </td>

                                <td class="px-4 py-3 text-right text-xs font-medium tabular-nums">
                                    {{ formatRupiah(entry.amount) }}
                                </td>

                                <td class="px-4 py-3 text-right text-xs tabular-nums text-slate-600">
                                    {{ formatRupiah(entry.balanceBefore) }}
                                </td>

                                <td class="px-4 py-3 text-right text-xs font-semibold tabular-nums text-slate-800">
                                    {{ formatRupiah(entry.balanceAfter) }}
                                </td>

                                <td class="px-4 py-3 text-right text-xs text-slate-600">
                                    {{ entry.sequence }}
                                </td>

                                <td class="whitespace-nowrap px-4 py-3 text-xs text-slate-600">
                                    {{ formatWibDateTime(entry.createdAt) }}
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>
        </template>
    </section>
</template>

<script setup>
import CashInRevisionActions from '../components/transactions/CashInRevisionActions.vue';
import CashOutRevisionActions from '../components/transactions/CashOutRevisionActions.vue';
import {
    computed,
    ref,
    watch
} from 'vue';

import {
    useRoute,
    useRouter
} from 'vue-router';

import {
    AlertCircle,
    ArrowLeft,
    LoaderCircle,
    RefreshCw
} from 'lucide-vue-next';

import {
    useAuthStore
} from '../stores/auth.js';

import {
    ApiError,
    apiRequest
} from '../services/api.js';

import {
    getFinancialTransaction,
    getFinancialTransactionLedger
} from '../services/financial-transactions.js';

import {
    formatRupiah
} from '../utils/money.js';

import {
    formatWibDateTime,
    transactionTypeLabel
} from '../utils/transaction-history.js';

import {
    transactionReferenceFields
} from '../utils/transaction-detail.js';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const transaction = ref(null);
const ledger = ref(null);
const revisionAvailable = ref(false);
const cashOutRevisionAvailable = ref(false);
const relatedLinks = computed(() => [
    ['reversesTransactionId',transaction.value?.type==='CASH_OUT_REVERSAL'?'Original Cash Out':'Original Cash In'],['replacementTransactionId',transaction.value?.type==='CASH_OUT_REVERSAL'?'Replacement Cash Out':'Replacement Cash In'],
    ['correctionTransactionId','Correction operation'],['compensationTransactionId','Compensation operation']
].filter(([field])=>transaction.value?.[field]).map(([field,label])=>({label,id:transaction.value[field]})));
const accountMetadata = ref({});
const isAccountReference = field => ['Physical Account ID', 'Source Account ID', 'Destination Account ID'].includes(field.label);
const accountLabel = id => accountMetadata.value[id] ? `${accountMetadata.value[id].code} — ${accountMetadata.value[id].name}` : '';
async function resolveAccounts(detail, ledgerResult, isCurrent) {
    if (!auth.isAuthenticated || !['ADMIN', 'FINANCE', 'VIEWER'].includes(auth.user?.role)) return {};
    const epoch = auth.sessionEpoch;
    const identity = auth.user?.id;
    const sameSession = () => isCurrent() && auth.isAuthenticated && auth.sessionEpoch === epoch && auth.user?.id === identity;
    const ids = [...new Set([...transactionReferenceFields(detail).filter(isAccountReference).map(field => field.value), ...ledgerResult.physicalLedger.map(entry => entry.accountId)])].filter(id => typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id));
    const resolved = await Promise.all(ids.map(async id => {
        try {
            const response = await apiRequest(`/api/v1/accounts/${encodeURIComponent(id)}`);
            if (!sameSession()) return null;
            const account = response?.account;
            if (account?.id !== id || typeof account.code !== 'string' || !account.code.trim() || typeof account.name !== 'string' || !account.name.trim()) return null;
            return [id, { code: account.code, name: account.name }];
        } catch (error) {
            if (sameSession() && error instanceof ApiError && error.status === 401) throw error;
            return null;
        }
    }));
    return sameSession() ? Object.fromEntries(resolved.filter(Boolean)) : {};
}

const loading = ref(false);
const errorMessage = ref('');
const reloadKey = ref(0);

const referenceFields = computed(() => {
    return transactionReferenceFields(
        transaction.value
    );
});

function refresh() {
    reloadKey.value += 1;
}

watch(
    [
        () => route.params.id,
        () => auth.sessionEpoch,
        () => auth.user?.id,
        () => auth.user?.role,
        () => auth.isAuthenticated,
        reloadKey
    ],
    async (_values, _previous, onCleanup) => {
        let current = true;

        onCleanup(() => {
            current = false;
        });

        loading.value = true;
        errorMessage.value = '';

        transaction.value = null;
        ledger.value = null;
        accountMetadata.value = {};
        revisionAvailable.value = false;
        cashOutRevisionAvailable.value = false;
        if (!auth.isAuthenticated) { loading.value = false; return; }

        try {
            const transactionId = route.params.id;

            const [detail, ledgerResult] =
                await Promise.all([
                    getFinancialTransaction(
                        transactionId,
                        { includeCapabilities: true }
                    ),
                    getFinancialTransactionLedger(
                        transactionId
                    )
                ]);

            if (!current) {
                return;
            }

            const record = detail?.transaction ?? detail;
            const available = detail?.revisionAvailable === true;
            const metadata = await resolveAccounts(record, ledgerResult, () => current);
            if (!current) return;
            accountMetadata.value = metadata;
            transaction.value = record;
            revisionAvailable.value = available;
            cashOutRevisionAvailable.value = detail?.cashOutRevisionAvailable === true;
            ledger.value = ledgerResult;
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
                    'Akun Anda tidak memiliki izin untuk membaca transaksi ini.';
            } else if (
                error instanceof ApiError &&
                error.status === 404
            ) {
                errorMessage.value =
                    'Transaksi tidak ditemukan.';
            } else if (
                error instanceof TypeError
            ) {
                errorMessage.value =
                    'ID transaksi tidak valid.';
            } else if (
                error instanceof ApiError &&
                error.code === 'INVALID_RESPONSE'
            ) {
                errorMessage.value =
                    'Data transaksi dari server tidak valid.';
            } else {
                errorMessage.value =
                    'Gagal mengambil detail transaksi. Periksa koneksi backend.';
            }
        } finally {
            if (current) {
                loading.value = false;
            }
        }
    },
    {
        immediate: true,
        flush: 'sync'
    }
);
</script>

<style scoped>
.detail-pilot { min-width: 0; color: var(--color-text-primary); }
.detail-pilot h1 { font-size: var(--page-title-size); }
.detail-pilot > div, .detail-summary, .detail-references, .detail-ledger { border-radius: 8px; }
.detail-pilot button { min-height: 36px; border-radius: 5px; }
.detail-pilot :is(button, a, [tabindex]):focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.detail-pilot button:disabled { opacity: .5; }
.detail-summary-grid > div { min-width: 0; }
.detail-summary-grid > div > div:first-child, .detail-reference-grid > div > div:first-child { font-size: var(--label-size); color: var(--color-text-muted); }
.detail-summary-grid > div > div:last-child, .detail-reference-grid > div > div:last-child { overflow-wrap: anywhere; }
.detail-pilot .detail-amount { font-size: var(--kpi-size); line-height: 1.3; letter-spacing: -.02em; }
.detail-pilot .detail-badge { border-radius: 4px; padding-block: 3px; font-size: var(--label-size); font-weight: 600; white-space: nowrap; }
.detail-summary .detail-badge { padding-inline: 10px; }
.detail-reference-grid > div { padding-left: var(--space-3); border-left: 2px solid var(--color-border); }
.detail-reference-grid > div:last-child { padding-top: var(--space-2); }
.detail-ledger th { font-size: var(--label-size); font-weight: 500; text-transform: none; letter-spacing: normal; color: var(--color-text-secondary); }
.detail-ledger td, .detail-ledger th { padding-inline: var(--space-3); }
.detail-ledger td { vertical-align: middle; font-variant-numeric: tabular-nums; }
.detail-ledger td:nth-child(2) { max-width: 200px; overflow-wrap: anywhere; }
.detail-ledger td:nth-child(4), .detail-ledger td:nth-child(5), .detail-ledger td:nth-child(6), .detail-ledger td:nth-child(7) { text-align: right; white-space: nowrap; }
.detail-ledger td:last-child { white-space: normal; min-width: 125px; line-height: 1.6; }
.detail-ledger-scroll { scrollbar-width: thin; }
@media (prefers-reduced-motion: reduce) { .detail-pilot .animate-spin { animation: none; } }
</style>
