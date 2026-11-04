import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
    plugins: [
        vue(),
        tailwindcss()
    ],
    server: {
        port: 5173,
        strictPort: true,
        proxy: {
            '/health': {
                target: 'http://127.0.0.1:3000',
                changeOrigin: true
            },
            '/ready': {
                target: 'http://127.0.0.1:3000',
                changeOrigin: true
            },
            '/api': {
                target: 'http://127.0.0.1:3000',
                changeOrigin: true
            }
        }
    }
});