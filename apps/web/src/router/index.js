import { createRouter, createWebHistory } from 'vue-router';

import OverviewView from '../views/OverviewView.vue';

const routes = [
    {
        path: '/',
        name: 'overview',
        component: OverviewView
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