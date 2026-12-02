
import {
    createRouter,
    createWebHistory
} from 'vue-router';

import OverviewView from '../views/OverviewView.vue';
import LoginView from '../views/LoginView.vue';
import PhysicalAccountsView from '../views/PhysicalAccountsView.vue';

import FinancialTransactionsView from '../views/FinancialTransactionsView.vue';
import FinancialTransactionDetailView from '../views/FinancialTransactionDetailView.vue';

import CashInView from '../views/CashInView.vue';
import CashOutView from '../views/CashOutView.vue';
import BookTransferView from '../views/BookTransferView.vue';
import { bookTransferGuard } from '../services/book-transfer-access.js';
import ReallocationView from '../views/ReallocationView.vue';
import { reallocationGuard } from '../services/reallocation-access.js';
import AllocationSettingsView from '../views/AllocationSettingsView.vue';
import { useAuthStore } from '../stores/auth.js';
import { allocationSettingsGuard } from '../services/allocation-settings-access.js';

import CashFlowReportView from '../views/CashFlowReportView.vue';
import {cashFlowGuard} from '../services/cash-flow-report.js';
import CashOutSummaryReportView from '../views/CashOutSummaryReportView.vue';
import { cashOutSummaryGuard } from '../services/cash-out-summary-report.js';

import AccountBalanceReportView from '../views/AccountBalanceReportView.vue';
import {accountBalanceReportGuard} from '../services/account-balance-report.js';

import AccountMovementReportView from '../views/AccountMovementReportView.vue';
import {accountMovementReportGuard} from '../services/account-movement-report.js';

import AllocationMovementReportView from '../views/AllocationMovementReportView.vue';
import {allocationMovementReportGuard} from '../services/allocation-movement-report.js';
import AllocationBalanceReportView from '../views/AllocationBalanceReportView.vue';
import {allocationReportGuard} from '../services/allocation-balance-report.js';

const routes = [
    {path:'/reports/cash-out-summary',name:'cash-out-summary-report',component:CashOutSummaryReportView,meta:{requiresAuth:true},beforeEnter:to=>cashOutSummaryGuard(useAuthStore(),to)},
    {path:'/reports/allocation-movements',name:'allocation-movement-report',component:AllocationMovementReportView,meta:{requiresAuth:true},beforeEnter:to=>allocationMovementReportGuard(useAuthStore(),to)},
    {path:'/reports/allocation-balances',name:'allocation-balance-report',component:AllocationBalanceReportView,meta:{requiresAuth:true},beforeEnter:to=>allocationReportGuard(useAuthStore(),to)},
    {path:'/reports/account-movements',name:'account-movement-report',component:AccountMovementReportView,meta:{requiresAuth:true},beforeEnter:to=>accountMovementReportGuard(useAuthStore(),to)},
    {path:'/reports/account-balances',name:'account-balance-report',component:AccountBalanceReportView,meta:{requiresAuth:true},beforeEnter:to=>accountBalanceReportGuard(useAuthStore(),to)},
    {path:'/reports/cash-flow',name:'cash-flow-report',component:CashFlowReportView,meta:{requiresAuth:true},beforeEnter:to=>cashFlowGuard(useAuthStore(),to)},
    { path: '/book-transfer', name: 'book-transfer', component: BookTransferView,
      meta: { requiresAuth: true }, beforeEnter: to => bookTransferGuard(useAuthStore(), to) },
    { path: '/reallocation', name: 'reallocation', component: ReallocationView,
      meta: { requiresAuth: true }, beforeEnter: to => reallocationGuard(useAuthStore(), to) },
    {
        path: '/allocation-settings',
        name: 'allocation-settings',
        component: AllocationSettingsView,
        meta: { requiresAuth: true },
        beforeEnter: to => allocationSettingsGuard(useAuthStore(), to)
    },
    {
        path: '/login',
        name: 'login',
        component: LoginView
    },
    {
        path: '/',
        name: 'overview',
        component: OverviewView,
        meta: {
            requiresAuth: true
        }
    },
    {
        path: '/accounts',
        name: 'physical-accounts',
        component: PhysicalAccountsView,
        meta: {
            requiresAuth: true
        }
    },
    {
        path: '/cash-in',
        name: 'cash-in',
        component: CashInView,
        meta: {
            requiresAuth: true
        }
    },
    {
        path: '/cash-out',
        name: 'cash-out',
        component: CashOutView,
        meta: { requiresAuth: true }
    },
    {
        path: '/transactions',
        name: 'financial-transactions',
        component: FinancialTransactionsView,
        meta: {
            requiresAuth: true
        }
    },
    {
        path: '/transactions/:id',
        name: 'financial-transaction-detail',
        component: FinancialTransactionDetailView,
        meta: {
            requiresAuth: true
        }
    },
    {
        path: '/:pathMatch(.*)*',
        redirect: '/'
    }
];

const router = createRouter({
    history: createWebHistory(),
    routes
});

export default router;
