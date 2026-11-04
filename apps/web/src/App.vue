<template>
    <div class="min-h-screen bg-slate-50">
        <aside
            class="fixed inset-y-0 left-0 z-30 hidden w-[255px] bg-slate-900 text-slate-100 md:block"
        >
            <div class="flex h-[59px] items-center border-b border-slate-700 px-5">
                <div>
                    <div class="text-[15px] font-semibold tracking-wide">
                        ZHR FINANCE
                    </div>
                    <div class="text-[11px] text-slate-400">
                        Financial Management V2
                    </div>
                </div>
            </div>

            <nav class="p-3">
                <div class="mb-3 px-3 pt-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Workspace
                </div>

                <RouterLink
                    to="/"
                    class="flex h-10 items-center gap-3 rounded-sm bg-slate-700 px-3 text-sm font-medium text-white"
                >
                    <LayoutDashboard :size="17" />
                    <span>Overview</span>
                </RouterLink>

                <div class="mt-6 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Financial Operations
                </div>

                <div class="mt-2 space-y-1">
                    <div
                        v-for="item in upcomingMenus"
                        :key="item"
                        class="flex h-10 items-center rounded-sm px-3 text-sm text-slate-500"
                    >
                        {{ item }}
                    </div>
                </div>

                <div class="mt-6 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Administration
                </div>

                <div class="mt-2 px-3 text-sm text-slate-500">
                    Allocation Settings
                </div>
            </nav>
        </aside>

        <div class="md:pl-[255px]">
            <header
                class="sticky top-0 z-20 flex h-[59px] items-center justify-between border-b border-slate-200 bg-white px-5"
            >
                <div class="flex items-center gap-3">
                    <Landmark :size="19" class="text-slate-600" />

                    <span class="text-sm font-semibold text-slate-700">
                        ZHR Finance V2
                    </span>
                </div>

                <div class="flex items-center gap-2">
                    <span class="h-2 w-2 rounded-full bg-amber-400"></span>

                    <span class="text-xs text-slate-500">
                        Development
                    </span>
                </div>
            </header>

            <main class="p-5">
                <RouterView />
            </main>
        </div>
    </div>
</template>

<script setup>
import { RouterLink, RouterView } from 'vue-router';
import { Landmark, LayoutDashboard } from 'lucide-vue-next';

const upcomingMenus = [
    'Cash In',
    'Cash Out',
    'Book Transfer',
    'Allocation Reallocation',
    'Transaction History'
];
</script>