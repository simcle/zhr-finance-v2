
<template>
    <div
        v-if="route.meta.requiresAuth"
        class="min-h-screen bg-slate-50"
    >
        <aside
            class="fixed inset-y-0 left-0 z-30 hidden w-[255px] bg-slate-900 text-slate-100 md:block"
        >
            <div
                class="flex h-[59px] items-center border-b border-slate-700 px-5"
            >
                <div>
                    <div
                        class="text-[15px] font-semibold tracking-wide"
                    >
                        ZHR FINANCE
                    </div>

                    <div class="text-[11px] text-slate-400">
                        Financial Management V2
                    </div>
                </div>
            </div>

            <nav class="p-3">
                <div
                    class="mb-3 px-3 pt-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500"
                >
                    Workspace
                </div>

                <RouterLink
                    to="/"
                    class="flex h-10 items-center gap-3 rounded-sm px-3 text-sm font-medium transition-colors"
                    :class="
                        route.name === 'overview'
                            ? 'bg-slate-700 text-white'
                            : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    "
                >
                    <LayoutDashboard :size="17" />
                    <span>Overview</span>
                </RouterLink>

                <div
                    class="mt-6 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500"
                >
                    Financial Operations
                </div>

                <RouterLink
                    to="/accounts"
                    class="mt-2 flex h-10 items-center gap-3 rounded-sm px-3 text-sm font-medium transition-colors"
                    :class="
                        route.name === 'physical-accounts'
                            ? 'bg-slate-700 text-white'
                            : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    "
                >
                    <WalletCards :size="17" />
                    <span>Physical Accounts</span>
                </RouterLink>

                <RouterLink
                    to="/transactions"
                    class="mt-2 flex h-10 items-center gap-3 rounded-sm px-3 text-sm font-medium transition-colors"
                    :class="
                        route.path.startsWith('/transactions')
                            ? 'bg-slate-700 text-white'
                            : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    "
                >
                    <History :size="17" />
                    <span>Transaction History</span>
                </RouterLink>


                <RouterLink
                    v-if="auth.canManageAccounts"
                    to="/cash-in"
                    class="mt-2 flex h-10 items-center gap-3 rounded-sm px-3 text-sm font-medium transition-colors"
                    :class="
                        route.name === 'cash-in'
                            ? 'bg-slate-700 text-white'
                            : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    "
                >
                    <ArrowDownToLine :size="17" />
                    <span>Cash In</span>
                </RouterLink>

                <RouterLink
                    v-if="auth.canManageAccounts"
                    to="/cash-out"
                    class="mt-2 flex h-10 items-center gap-3 rounded-sm px-3 text-sm font-medium transition-colors"
                    :class="
                        route.name === 'cash-out'
                            ? 'bg-slate-700 text-white'
                            : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    "
                >
                    <ArrowUpFromLine :size="17" />
                    <span>Cash Out</span>
                </RouterLink>

                <RouterLink
                    v-if="auth.canManageAccounts"
                    to="/reallocation"
                    class="mt-2 flex h-10 items-center gap-3 rounded-sm px-3 text-sm font-medium transition-colors"
                    :class="
                        route.name === 'reallocation'
                            ? 'bg-slate-700 text-white'
                            : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    "
                >
                    <ArrowUpFromLine :size="17" />
                    <span>Reallocation</span>
                </RouterLink>

                <RouterLink
                    v-if="auth.canManageAccounts"
                    to="/book-transfer"
                    class="mt-2 flex h-10 items-center gap-3 rounded-sm px-3 text-sm font-medium transition-colors"
                    :class="
                        route.name === 'book-transfer'
                            ? 'bg-slate-700 text-white'
                            : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    "
                >
                    <ArrowUpFromLine :size="17" />
                    <span>Book Transfer</span>
                </RouterLink>


                <div class="mt-2 space-y-1">
                    <div
                        v-for="item in upcomingMenus"
                        :key="item"
                        class="flex h-10 items-center rounded-sm px-3 text-sm text-slate-500"
                    >
                        {{ item }}
                    </div>
                </div>

                <div
                    class="mt-6 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500"
                >
                    Administration
                </div>

                <RouterLink
                    v-if="canReadAllocationSettings(auth)"
                    to="/allocation-settings"
                    class="mt-2 flex h-10 items-center rounded-sm px-3 text-sm font-medium transition-colors"
                    :class="route.name === 'allocation-settings' ? 'bg-slate-700 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'"
                >Allocation Settings</RouterLink>
            </nav>
        </aside>

        <div class="md:pl-[255px]">
            <header
                class="sticky top-0 z-20 flex h-[59px] items-center justify-between border-b border-slate-200 bg-white px-5"
            >
                <div class="flex items-center gap-3">
                    <Landmark
                        :size="19"
                        class="text-slate-600"
                    />

                    <span
                        class="text-sm font-semibold text-slate-700"
                    >
                        ZHR Finance V2
                    </span>
                </div>

                <div class="flex items-center gap-4">
                    <div class="hidden text-right sm:block">
                        <div
                            class="max-w-[220px] truncate text-xs font-medium text-slate-700"
                        >
                            {{ auth.user?.email }}
                        </div>

                        <div class="text-[11px] text-slate-500">
                            {{ auth.user?.role }}
                        </div>
                    </div>

                    <button
                        type="button"
                        :disabled="loggingOut"
                        class="flex h-9 items-center gap-2 rounded-sm border border-slate-200 px-3 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-60"
                        @click="handleLogout"
                    >
                        <LogOut :size="15" />

                        {{
                            loggingOut
                                ? 'Keluar...'
                                : 'Logout'
                        }}
                    </button>
                </div>
            </header>

            <main class="p-5">
                <div
                    v-if="logoutError"
                    role="alert"
                    class="mb-4 rounded-sm border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
                >
                    {{ logoutError }}
                </div>

                <RouterView />
            </main>
        </div>
    </div>

    <RouterView v-else />
</template>

<script setup>
import { ref } from 'vue';
import { canReadAllocationSettings } from './services/allocation-settings-access.js';

import {
    RouterLink,
    RouterView,
    useRoute,
    useRouter
} from 'vue-router';

import {
    History,
    Landmark,
    LayoutDashboard,
    LogOut,
    WalletCards,
    ArrowDownToLine,
    ArrowUpFromLine
} from 'lucide-vue-next';

import {
    useAuthStore
} from './stores/auth.js';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const loggingOut = ref(false);
const logoutError = ref('');

const upcomingMenus = [];

async function handleLogout() {
    if (loggingOut.value) {
        return;
    }

    loggingOut.value = true;
    logoutError.value = '';

    try {
        await auth.logout();

        await router.replace({
            name: 'login'
        });
    } catch {
        logoutError.value =
            'Logout gagal. Periksa koneksi backend dan coba kembali.';
    } finally {
        loggingOut.value = false;
    }
}
</script>
