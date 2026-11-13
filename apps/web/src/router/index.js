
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

const routes = [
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
