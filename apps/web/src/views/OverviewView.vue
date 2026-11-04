<template>
    <div class="space-y-5">
        <div>
            <h1 class="page-title">
                Overview
            </h1>

            <p class="page-description mt-1">
                Ringkasan pengelolaan keuangan ZHR Leather.
            </p>
        </div>

        <div class="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div
                v-for="card in summaryCards"
                :key="card.title"
                class="card p-5"
            >
                <div class="flex items-center justify-between">
                    <span class="text-[13px] text-slate-500">
                        {{ card.title }}
                    </span>

                    <Wallet :size="17" class="text-slate-400" />
                </div>

                <div class="mt-4 text-[26px] font-semibold text-slate-800">
                    —
                </div>

                <div class="mt-2 text-xs text-slate-400">
                    Belum ada data keuangan
                </div>
            </div>
        </div>

        <div class="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <section class="card p-5">
                <h2 class="section-title">
                    Physical Account
                </h2>

                <p class="mt-1 text-[13px] text-slate-500">
                    Saldo rekening fisik berdasarkan Unified Ledger.
                </p>

                <div class="flex min-h-48 flex-col items-center justify-center gap-3">
                    <Landmark :size="28" class="text-slate-300" />

                    <p class="text-sm text-slate-400">
                        Data Account belum tersedia.
                    </p>
                </div>
            </section>

            <section class="card p-5">
                <h2 class="section-title">
                    Fund Allocation
                </h2>

                <p class="mt-1 text-[13px] text-slate-500">
                    Saldo alokasi berdasarkan Allocation Movement.
                </p>

                <div class="flex min-h-48 flex-col items-center justify-center gap-3">
                    <Network :size="28" class="text-slate-300" />

                    <p class="text-sm text-slate-400">
                        Data Allocation belum tersedia.
                    </p>
                </div>
            </section>
        </div>

        <div class="card p-5">
            <div class="flex flex-wrap items-center justify-between gap-3">
                <div>
                    <h2 class="section-title">
                        System Status
                    </h2>

                    <p class="mt-1 text-[13px] text-slate-500">
                        Koneksi ke ZHR Finance Backend.
                    </p>
                </div>

                <button
                    type="button"
                    class="flex h-[35px] items-center gap-2 rounded-sm border border-slate-300 px-4 text-[13px] hover:bg-slate-50 disabled:opacity-50"
                    :disabled="loading"
                    @click="checkBackend"
                >
                    <RefreshCw :size="14" :class="{ 'animate-spin': loading }" />

                    Periksa Koneksi
                </button>
            </div>

            <div class="mt-5 flex items-center gap-2 text-sm">
                <span
                    class="h-2.5 w-2.5 rounded-full"
                    :class="statusColor"
                ></span>

                {{ statusLabel }}
            </div>
        </div>
    </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';

import {
    Landmark,
    Network,
    RefreshCw,
    Wallet
} from 'lucide-vue-next';

const summaryCards = [
    { title: 'Total Physical Balance' },
    { title: 'Total Fund Allocation' },
    { title: 'Reconciliation Difference' }
];

const loading = ref(false);
const backendStatus = ref('unknown');

const statusColor = computed(() => {
    if (backendStatus.value === 'online') {
        return 'bg-green-500';
    }

    if (backendStatus.value === 'offline') {
        return 'bg-red-500';
    }

    return 'bg-amber-400';
});

const statusLabel = computed(() => {
    if (backendStatus.value === 'online') {
        return 'Backend API Connected';
    }

    if (backendStatus.value === 'offline') {
        return 'Backend API Unavailable';
    }

    return 'Belum diperiksa';
});

async function checkBackend() {
    loading.value = true;

    try {
        const response = await fetch('/health', {
            cache: 'no-store'
        });

        if (!response.ok) {
            throw new Error('Health request failed');
        }

        const data = await response.json();

        backendStatus.value =
            data.status === 'ok' ? 'online' : 'offline';
    } catch {
        backendStatus.value = 'offline';
    } finally {
        loading.value = false;
    }
}

onMounted(() => {
    checkBackend();
});
</script>