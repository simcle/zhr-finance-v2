
import { createApp } from 'vue';
import { createPinia } from 'pinia';

import App from './App.vue';
import router from './router/index.js';

import {
    installAuthGuard
} from './router/auth-guard.js';

import './assets/main.css';

const app = createApp(App);
const pinia = createPinia();

app.use(pinia);

installAuthGuard(router, pinia);

app.use(router);
app.mount('#app');
