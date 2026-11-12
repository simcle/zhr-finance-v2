
<template>
    <section class="space-y-5">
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
                    Read-only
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

        <div
            v-if="loading"
            role="status"
            aria-live="polite"
            class="flex items-center justify-center gap-2 rounded-sm border border-slate-200 bg-white px-5 py-20 text-sm text-slate-500"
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
            <div class="rounded-sm border border-slate-200 bg-white">
                <div class="border-b border-slate-200 px-5 py-4">
                    <h2 class="text-sm font-semibold text-slate-800">
                        Transaction Information
                    </h2>
                    <p class="mt-1 text-xs text-slate-500">
                        Informasi transaksi berdasarkan catatan backend.
                    </p>
                </div>

                <div class="grid gap-x-8 gap-y-5 p-5 md:grid-cols-2 xl:grid-cols-3">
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
                            {{ transactionTypeLabel(transaction.type) }}
                        </div>
                    </div>

                    <div>
                        <div class="text-xs text-slate-500">
                            Status
                        </div>

                        <div class="mt-1">
                            <span
                                class="inline-flex rounded-sm border px-2 py-1 text-[11px] font-medium"
                                :class="
                                    transaction.status === 'POSTED'
                                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                        : 'border-slate-200 bg-slate-100 text-slate-600'
                                "
                            >
                                {{ transaction.status }}
                            </span>
                        </div>
                    </div>

                    <div>
                        <div class="text-xs text-slate-500">
                            Amount
                        </div>

                        <div class="mt-1 text-xl font-semibold tabular-nums text-slate-900">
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

                    <div class="min-w-0 md:col-span-2 xl:col-span-3">
                        <div class="text-xs text-slate-500">
                            Description
                        </div>

                        <div class="mt-1 whitespace-pre-wrap break-words text-sm text-slate-800">
                            {{ transaction.description || '—' }}
                        </div>
                    </div>
                </div>
            </div>

            <!-- Transaction references -->
            <div class="rounded-sm border border-slate-200 bg-white">
                <div class="border-b border-slate-200 px-5 py-4">
                    <h2 class="text-sm font-semibold text-slate-800">
                        Transaction References
                    </h2>

                    <p class="mt-1 text-xs text-slate-500">
                        Referensi rekening, alokasi, atau kebijakan sesuai jenis transaksi.
                    </p>
                </div>

                <div class="grid gap-x-8 gap-y-5 p-5 md:grid-cols-2">
                    <div
                        v-for="field in referenceFields"
                        :key="field.label"
                        class="min-w-0"
                    >
                        <div class="text-xs text-slate-500">
                            {{ field.label }}
                        </div>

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
            <div class="overflow-hidden rounded-sm border border-slate-200 bg-white">
                <div class="border-b border-slate-200 px-5 py-4">
                    <h2 class="text-sm font-semibold text-slate-800">
                        Physical Ledger
                    </h2>

                    <p class="mt-1 text-xs text-slate-500">
                        {{ ledger.physicalLedger.length }} pergerakan rekening fisik
                    </p>
                </div>

                <div class="overflow-x-auto">
                    <table class="w-full min-w-[1050px] border-collapse text-left">
                        <thead class="bg-slate-50">
                            <tr class="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                                <th class="px-5 py-3">Entry</th>
                                <th class="px-5 py-3">Account ID</th>
                                <th class="px-5 py-3">Direction</th>
                                <th class="px-5 py-3 text-right">Amount</th>
                                <th class="px-5 py-3 text-right">Balance Before</th>
                                <th class="px-5 py-3 text-right">Balance After</th>
                                <th class="px-5 py-3 text-right">Sequence</th>
                                <th class="px-5 py-3">Created At</th>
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
                                <td class="px-5 py-4 text-xs text-slate-600">
                                    {{ entry.entryNo }}
                                </td>

                                <td class="px-5 py-4 font-mono text-xs text-slate-700">
                                    {{ entry.accountId }}
                                </td>

                                <td class="px-5 py-4">
                                    <span
                                        class="inline-flex rounded-sm border px-2 py-1 text-[11px] font-medium"
                                        :class="
                                            entry.direction === 'IN'
                                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                                : 'border-red-200 bg-red-50 text-red-700'
                                        "
                                    >
                                        {{ entry.direction }}
                                    </span>
                                </td>

                                <td class="px-5 py-4 text-right text-xs font-medium tabular-nums">
                                    {{ formatRupiah(entry.amount) }}
                                </td>

                                <td class="px-5 py-4 text-right text-xs tabular-nums text-slate-600">
                                    {{ formatRupiah(entry.balanceBefore) }}
                                </td>

                                <td class="px-5 py-4 text-right text-xs font-semibold tabular-nums text-slate-800">
                                    {{ formatRupiah(entry.balanceAfter) }}
                                </td>

                                <td class="px-5 py-4 text-right text-xs text-slate-600">
                                    {{ entry.sequence }}
                                </td>

                                <td class="whitespace-nowrap px-5 py-4 text-xs text-slate-600">
                                    {{ formatWibDateTime(entry.createdAt) }}
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>

            <!-- Allocation ledger -->
            <div class="overflow-hidden rounded-sm border border-slate-200 bg-white">
                <div class="border-b border-slate-200 px-5 py-4">
                    <h2 class="text-sm font-semibold text-slate-800">
                        Allocation Ledger
                    </h2>

                    <p class="mt-1 text-xs text-slate-500">
                        {{ ledger.allocationLedger.length }} pergerakan alokasi
                    </p>
                </div>

                <div class="overflow-x-auto">
                    <table class="w-full min-w-[1050px] border-collapse text-left">
                        <thead class="bg-slate-50">
                            <tr class="border-b border-slate-200 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                                <th class="px-5 py-3">Entry</th>
                                <th class="px-5 py-3">Allocation LEAF ID</th>
                                <th class="px-5 py-3">Direction</th>
                                <th class="px-5 py-3 text-right">Amount</th>
                                <th class="px-5 py-3 text-right">Balance Before</th>
                                <th class="px-5 py-3 text-right">Balance After</th>
                                <th class="px-5 py-3 text-right">Sequence</th>
                                <th class="px-5 py-3">Created At</th>
                            </tr>
                        </thead>

                        <tbody class="divide-y divide-slate-100">
                            <tr v-if="ledger.allocationLedger.length === 0">
                                <td
                                    colspan="8"
                                    class="px-5 py-10 text-center text-sm text-slate-500"
                                >
                                    Tidak ada pergerakan Allocation Ledger.
                                </td>
                            </tr>

                            <tr
                                v-for="entry in ledger.allocationLedger"
                                :key="entry.id"
                                class="hover:bg-slate-50"
                            >
                                <td class="px-5 py-4 text-xs text-slate-600">
                                    {{ entry.entryNo }}
                                </td>

                                <td class="px-5 py-4 font-mono text-xs text-slate-700">
                                    {{ entry.allocationId }}
                                </td>

                                <td class="px-5 py-4">
                                    <span
                                        class="inline-flex rounded-sm border px-2 py-1 text-[11px] font-medium"
                                        :class="
                                            entry.direction === 'IN'
                                                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                                : 'border-red-200 bg-red-50 text-red-700'
                                        "
                                    >
                                        {{ entry.direction }}
                                    </span>
                                </td>

                                <td class="px-5 py-4 text-right text-xs font-medium tabular-nums">
                                    {{ formatRupiah(entry.amount) }}
                                </td>

                                <td class="px-5 py-4 text-right text-xs tabular-nums text-slate-600">
                                    {{ formatRupiah(entry.balanceBefore) }}
                                </td>

                                <td class="px-5 py-4 text-right text-xs font-semibold tabular-nums text-slate-800">
                                    {{ formatRupiah(entry.balanceAfter) }}
                                </td>

                                <td class="px-5 py-4 text-right text-xs text-slate-600">
                                    {{ entry.sequence }}
                                </td>

                                <td class="whitespace-nowrap px-5 py-4 text-xs text-slate-600">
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
    ApiError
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

        try {
            const transactionId = route.params.id;

            const [detail, ledgerResult] =
                await Promise.all([
                    getFinancialTransaction(
                        transactionId
                    ),
                    getFinancialTransactionLedger(
                        transactionId
                    )
                ]);

            if (!current) {
                return;
            }

            transaction.value = detail;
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
        immediate: true
    }
);
</script>
