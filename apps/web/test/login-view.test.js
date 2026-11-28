import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { parse, compileScript, compileTemplate, compileStyle } from '@vue/compiler-sfc';
const dom = new JSDOM('<!doctype html><html><body></body></html>');
for (const name of ['window', 'document', 'Document', 'ShadowRoot', 'HTMLElement', 'Element', 'SVGElement', 'Node', 'Event']) globalThis[name] = dom.window[name];
after(() => dom.window.close());
const Vue = await import('vue'), Icons = await import('lucide-vue-next');
const { ApiError } = await import('../src/services/api.js');
const filename = new URL('../src/views/LoginView.vue', import.meta.url);
const { descriptor, errors } = parse(readFileSync(filename, 'utf8'));
assert.deepEqual(errors, []);
const script = compileScript(descriptor, { id: 'login-view-test' });
const code = script.content.replace(/^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/gm, (_m, bindings, source) => `const ${bindings} = imports[${JSON.stringify(source)}];`).replace('export default', 'return');
const template = compileTemplate({ source: descriptor.template.content, filename: filename.pathname, id: 'login-view-test', compilerOptions: { mode: 'function', bindingMetadata: script.bindings } });
assert.deepEqual(template.errors, []);
const flush = async () => { await new Promise(resolve => setImmediate(resolve)); await Vue.nextTick(); };
async function view(options, run) {
    const calls = [], navigation = [];
    const auth = Vue.reactive({ sessionError: options.sessionError ?? '', login: async payload => { calls.push({ ...payload }); return options.login?.(payload); } });
    const component = new Function('imports', code)({ vue: Vue, 'vue-router': { useRoute: () => ({ query: { redirect: options.redirect } }), useRouter: () => ({ replace: async path => navigation.push(path) }) }, 'lucide-vue-next': Icons, '../stores/auth.js': { useAuthStore: () => auth }, '../services/api.js': { ApiError } });
    component.render = new Function('Vue', template.code)(Vue);
    const root = document.createElement('div'); document.body.append(root);
    const app = Vue.createApp(component); app.mount(root);
    const email = root.querySelector('#login-email'), password = root.querySelector('#login-password'), button = root.querySelector('button');
    const fill = () => { email.value = 'admin@example.test'; email.dispatchEvent(new Event('input', { bubbles: true })); password.value = 'test-only-password'; password.dispatchEvent(new Event('input', { bubbles: true })); };
    try { await run({ root, email, password, button, calls, navigation, fill, auth }); } finally { app.unmount(); root.remove(); }
}
test('Login preserves labelled required fields, autocomplete and native empty/email validation', () => view({}, async v => {
    assert.equal(v.email.type, 'email'); assert.equal(v.password.type, 'password');
    assert.equal(v.email.autocomplete, 'username'); assert.equal(v.password.autocomplete, 'current-password');
    assert.equal(v.email.required, true); assert.equal(v.password.required, true);
    assert.equal(v.root.querySelector('label[for="login-email"]').textContent.trim(), 'Email');
    v.button.click(); await flush(); assert.equal(v.calls.length, 0);
    v.fill(); v.email.value = 'invalid-email'; v.button.click(); await flush(); assert.equal(v.calls.length, 0);
}));
test('Successful login preserves exact credentials, clears password and navigates to safe redirect', () => view({ redirect: '/financial-transactions' }, async v => {
    v.fill(); v.button.click(); await flush();
    assert.deepEqual(v.calls, [{ email: 'admin@example.test', password: 'test-only-password' }]);
    assert.equal(v.password.value, ''); assert.deepEqual(v.navigation, ['/financial-transactions']);
}));
for (const redirect of ['//external.test', '/login', '/\\external.test']) test(`Unsafe redirect ${redirect} remains rejected`, () => view({ redirect }, async v => {
    v.fill(); v.button.click(); await flush(); assert.deepEqual(v.navigation, ['/']);
}));
test('Pending login exposes loading/disabled state and prevents duplicate submission', () => {
    let resolve;
    return view({ login: () => new Promise(done => { resolve = done; }) }, async v => {
        v.fill(); v.button.click(); await flush(); assert.equal(v.button.disabled, true); assert.equal(v.button.getAttribute('aria-busy'), 'true');
        assert.match(v.button.textContent, /Memverifikasi/); assert.ok(v.button.querySelector('.animate-spin'));
        v.root.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await flush(); assert.equal(v.calls.length, 1);
        resolve(); await flush(); assert.equal(v.button.disabled, false); assert.equal(v.button.getAttribute('aria-busy'), 'false');
    });
});
for (const [status, message] of [[401, /Email atau password tidak sesuai/], [429, /Terlalu banyak percobaan/], [500, /Periksa koneksi backend/]]) test(`Login ${status} preserves authentication error and allows deliberate retry`, () => view({ login: async () => { throw new ApiError(status, 'TEST_ERROR', 'Internal detail'); } }, async v => {
    v.fill(); v.button.click(); await flush(); assert.match(v.root.querySelector('[role="alert"]').textContent, message);
    assert.doesNotMatch(v.root.textContent, /Internal detail/); assert.equal(v.button.disabled, false); assert.equal(v.password.value, 'test-only-password'); assert.deepEqual(v.navigation, []);
}));
test('Existing session error remains visible before submission', () => view({ sessionError: 'Sesi berakhir.' }, async v => {
    assert.match(v.root.querySelector('[role="alert"]').textContent, /Sesi berakhir/); assert.equal(v.calls.length, 0);
}));
test('Scoped desktop styling compiles and preserves visible control/button focus with reduced motion', () => {
    for (const style of descriptor.styles) assert.deepEqual(compileStyle({ source: style.content, filename: filename.pathname, id: 'data-v-login-view-test', scoped: true }).errors, []);
    const css = descriptor.styles.map(style => style.content).join('\n');
    assert.match(css, /min-width: 1024px/); assert.match(css, /input:focus\s*\{[^}]*border: 2px solid var\(--color-primary\)/);
    assert.match(css, /button:focus-visible/); assert.match(css, /prefers-reduced-motion: reduce/);
});
