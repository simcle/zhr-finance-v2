
<template>
    <div
        v-if="route.meta.requiresAuth"
        class="app-shell min-h-screen bg-slate-50"
    >
        <aside
            class="shell-sidebar fixed inset-y-0 left-0 z-30 hidden w-[255px] bg-slate-900 text-slate-100 md:block"
        >
            <div
                class="shell-brand flex h-[59px] items-center border-b border-slate-700 px-5"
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

            <nav class="shell-nav p-3" aria-label="Navigasi utama">
                <div
                    class="shell-nav-heading mb-3 px-3 pt-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500"
                >
                    Workspace
                </div>

                <RouterLink
                    to="/"
                    :aria-current="route.name === 'overview' ? 'page' : undefined"
                    class="shell-nav-link flex h-10 items-center gap-3 rounded-sm px-3 text-sm font-medium transition-colors"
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
                    class="shell-nav-heading mt-6 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500"
                >
                    Financial Operations
                </div>

                <RouterLink
                    to="/accounts"
                    :aria-current="route.name === 'physical-accounts' ? 'page' : undefined"
                    class="shell-nav-link mt-2 flex h-10 items-center gap-3 rounded-sm px-3 text-sm font-medium transition-colors"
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
                    :aria-current="route.path.startsWith('/transactions') ? (route.path === '/transactions' ? 'page' : 'location') : undefined"
                    class="shell-nav-link mt-2 flex h-10 items-center gap-3 rounded-sm px-3 text-sm font-medium transition-colors"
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
                    :aria-current="route.name === 'cash-in' ? 'page' : undefined"
                    class="shell-nav-link mt-2 flex h-10 items-center gap-3 rounded-sm px-3 text-sm font-medium transition-colors"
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
                    :aria-current="route.name === 'cash-out' ? 'page' : undefined"
                    class="shell-nav-link mt-2 flex h-10 items-center gap-3 rounded-sm px-3 text-sm font-medium transition-colors"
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
                    :aria-current="route.name === 'reallocation' ? 'page' : undefined"
                    class="shell-nav-link mt-2 flex h-10 items-center gap-3 rounded-sm px-3 text-sm font-medium transition-colors"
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
                    :aria-current="route.name === 'book-transfer' ? 'page' : undefined"
                    class="shell-nav-link mt-2 flex h-10 items-center gap-3 rounded-sm px-3 text-sm font-medium transition-colors"
                    :class="
                        route.name === 'book-transfer'
                            ? 'bg-slate-700 text-white'
                            : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    "
                >
                    <ArrowUpFromLine :size="17" />
                    <span>Book Transfer</span>
                </RouterLink>


                <div v-if="auth.isAuthenticated && ['ADMIN','FINANCE'].includes(auth.user?.role)" class="shell-nav-heading mt-6 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Reporting</div>
                <RouterLink v-if="auth.isAuthenticated && ['ADMIN','FINANCE'].includes(auth.user?.role)" to="/reports/cash-flow" :aria-current="route.name === 'cash-flow-report' ? 'page' : undefined" class="shell-nav-link mt-2 flex h-10 items-center rounded-sm px-3 text-sm font-medium transition-colors" :class="route.name === 'cash-flow-report' ? 'bg-slate-700 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'"><Landmark :size="17" /><span>Cash Flow Report</span></RouterLink>
                <RouterLink v-if="auth.isAuthenticated && ['ADMIN','FINANCE'].includes(auth.user?.role)" to="/reports/account-balances" :aria-current="route.name === 'account-balance-report' ? 'page' : undefined" class="shell-nav-link mt-1 flex h-10 items-center rounded-sm px-3 text-sm font-medium transition-colors" :class="route.name === 'account-balance-report' ? 'bg-slate-700 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'"><Landmark :size="17" /><span>Account Balance Report</span></RouterLink>
                <RouterLink v-if="auth.isAuthenticated && ['ADMIN','FINANCE'].includes(auth.user?.role)" to="/reports/account-movements" :aria-current="route.name === 'account-movement-report' ? 'page' : undefined" class="shell-nav-link mt-1 flex h-10 items-center rounded-sm px-3 text-sm font-medium transition-colors" :class="route.name === 'account-movement-report' ? 'bg-slate-700 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'"><Landmark :size="17" /><span>Account Movement Report</span></RouterLink>
                <RouterLink v-if="auth.isAuthenticated && ['ADMIN','FINANCE'].includes(auth.user?.role)" to="/reports/allocation-balances" :aria-current="route.name === 'allocation-balance-report' ? 'page' : undefined" class="shell-nav-link mt-1 flex h-10 items-center rounded-sm px-3 text-sm font-medium transition-colors" :class="route.name === 'allocation-balance-report' ? 'bg-slate-700 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'"><Landmark :size="17" /><span>Allocation Balance Report</span></RouterLink>
                <RouterLink v-if="auth.isAuthenticated && ['ADMIN','FINANCE'].includes(auth.user?.role)" to="/reports/allocation-movements" :aria-current="route.name === 'allocation-movement-report' ? 'page' : undefined" class="shell-nav-link mt-1 flex h-10 items-center rounded-sm px-3 text-sm font-medium transition-colors" :class="route.name === 'allocation-movement-report' ? 'bg-slate-700 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'"><Landmark :size="17" /><span>Allocation Movement Report</span></RouterLink>

                <RouterLink v-if="auth.isAuthenticated && ['ADMIN','FINANCE'].includes(auth.user?.role)" to="/reports/cash-out-summary" :aria-current="route.name === 'cash-out-summary-report' ? 'page' : undefined" class="shell-nav-link mt-1 flex h-10 items-center rounded-sm px-3 text-sm font-medium transition-colors" :class="route.name === 'cash-out-summary-report' ? 'bg-slate-700 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'"><Landmark :size="17" /><span>Cash Out Summary</span></RouterLink>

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
                    class="shell-nav-heading mt-6 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500"
                >
                    Administration
                </div>

                <RouterLink
                    v-if="canReadAllocationSettings(auth)"
                    to="/allocation-settings"
                    :aria-current="route.name === 'allocation-settings' ? 'page' : undefined"
                    class="shell-nav-link mt-2 flex h-10 items-center rounded-sm px-3 text-sm font-medium transition-colors"
                    :class="route.name === 'allocation-settings' ? 'bg-slate-700 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'"
                ><Landmark :size="17" /><span>Allocation Settings</span></RouterLink>
            </nav>
        </aside>

        <div class="shell-workspace md:pl-[255px]">
            <header
                class="shell-topbar sticky top-0 z-20 flex h-[59px] items-center justify-between border-b border-slate-200 bg-white px-5"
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
                    <div class="shell-user hidden text-right sm:block">
                        <div
                            :title="auth.user?.email"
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
                        class="shell-logout flex h-9 items-center gap-2 rounded-sm border border-slate-200 px-3 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-60"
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

            <main class="shell-content p-5">
                <div
                    v-if="logoutError"
                    role="alert"
                    class="mb-4 rounded-sm border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
                >
                    {{ logoutError }}
                </div>

                <RouterView class="shell-page" />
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

<style scoped>
/* Overview is full-width inside the existing shell gutters. Apply its outer
   rules only to the routed root, overriding standalone page width fallbacks.
   Preserve each view's block/grid flow and its internal component spacing. */
.shell-content > :deep(.shell-page) {
    width: 100%;
    max-width: none;
    min-width: 0;
    margin: 0;
    padding: 0;
    row-gap: var(--space-5);
}
/* Desktop shell only: page controls and mobile layout retain their own styles. */
@media (min-width: 768px) {
    .shell-sidebar { display: flex; flex-direction: column; width: var(--sidebar-width); }
    .shell-brand { height: var(--navbar-height); min-height: var(--navbar-height); flex-shrink: 0; }
    .shell-nav { min-height: 0; flex: 1; overflow-y: auto; overscroll-behavior: contain; padding: var(--space-3); scrollbar-color: #64748b #0f172a; scrollbar-width: thin; }
    .shell-nav-heading { margin-block: var(--space-5) var(--space-2); padding-top: 0; color: #94a3b8; font-size: 11px; letter-spacing: .08em; }
    .shell-nav-heading:first-child { margin-top: var(--space-2); }
    .shell-nav :deep(.shell-nav-link) { display: flex; align-items: center; gap: var(--space-3); height: var(--control-height); margin-top: var(--space-1); padding-inline: 10px var(--space-3); border-left: 2px solid transparent; border-radius: 5px; font-size: var(--secondary-size); line-height: 1.4; }
    .shell-nav :deep(.shell-nav-link svg) { flex-shrink: 0; }
    .shell-nav :deep(.shell-nav-link[aria-current]) { background: #1e293b; border-left-color: #60a5fa; color: #ffffff; }
    .shell-nav :deep(.shell-nav-link:hover) { background: #1e293b; color: #ffffff; }
    .shell-nav :deep(.shell-nav-link:focus-visible) { outline: 2px solid #93c5fd; outline-offset: 2px; }
    .shell-workspace { min-width: 0; padding-left: var(--sidebar-width); }
    .shell-topbar { height: var(--navbar-height); padding-inline: var(--space-5); gap: var(--space-4); }
    .shell-topbar > div { min-width: 0; }
    .shell-topbar > div:first-child { gap: var(--space-2); }
    .shell-user { min-width: 0; padding-right: var(--space-4); border-right: 1px solid var(--color-border); }
    .shell-user > div:first-child { max-width: clamp(100px, 15vw, 220px); font-size: var(--secondary-size); }
    .shell-user > div:last-child { margin-top: 2px; font-size: var(--label-size); color: var(--color-text-muted); }
    .shell-logout { min-height: 36px; flex-shrink: 0; border-radius: 5px; border-color: var(--color-control-border); color: var(--color-text-secondary); }
    .shell-logout:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
    .shell-content { min-width: 0; padding: var(--space-5); }
}
@media (min-width: 768px) and (prefers-reduced-motion: reduce) { .shell-nav :deep(.shell-nav-link) { transition: none; } }
</style>
