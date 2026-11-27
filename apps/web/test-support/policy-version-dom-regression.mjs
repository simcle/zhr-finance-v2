// Explicit mounted-DOM regression; no application server or database is contacted.
// Run: npm run test:dom --workspace apps/web (also included in frontend tests).
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc';
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://127.0.0.1/' });
for (const name of ['window', 'document', 'HTMLElement', 'Element', 'Node', 'SVGElement', 'HTMLIFrameElement', 'HTMLButtonElement', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLTextAreaElement', 'MutationObserver', 'Event', 'MouseEvent', 'KeyboardEvent', 'FocusEvent', 'sessionStorage', 'getComputedStyle']) {
    Object.defineProperty(globalThis, name, { configurable: true, value: typeof dom.window[name] === 'function' && name === 'getComputedStyle' ? dom.window[name].bind(dom.window) : dom.window[name] });
}
// jsdom has no layout observer; the regression exercises selection, not geometry.
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.requestAnimationFrame = callback => setTimeout(callback, 0);
globalThis.cancelAnimationFrame = clearTimeout;
HTMLElement.prototype.scrollIntoView = function () {};
const Vue = await import('vue'), Headless = await import('@headlessui/vue'), Icons = await import('lucide-vue-next');
const format = await import('../src/utils/allocation-settings-format.js');
const service = await import('../src/services/allocation-policy-admin.js');
const editor = await import('../src/services/allocation-policy-editor.js');
const hierarchyService = await import('../src/services/allocation-hierarchy-admin.js');
const hierarchyEditor = await import('../src/services/allocation-hierarchy-editor.js');
function compile(path, imports) {
    const { descriptor } = parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
    for (const block of descriptor.styles) { const style = document.createElement('style'); style.textContent = block.content; document.head.append(style); }
    const script = compileScript(descriptor, { id: path });
    const code = script.content.replace(/^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/gm, (_m, bindings, source) => {
        if (bindings.trim().startsWith('{')) return `const ${bindings.replace(/\bas\b/g, ':')} = imports[${JSON.stringify(source)}];`;
        return `const ${bindings} = imports[${JSON.stringify(source)}].default;`;
    }).replace('export default', 'return');
    const component = new Function('imports', code)(imports);
    const template = compileTemplate({ source: descriptor.template.content, filename: path, id: path, compilerOptions: { mode: 'function', bindingMetadata: script.bindings } });
    assert.deepEqual(template.errors, []);
    component.render = new Function('Vue', template.code)(Vue);
    return component;
}
const select = compile('../src/components/ui/AppSelect.vue', { vue: Vue, '@headlessui/vue': Headless, 'lucide-vue-next': Icons });
const snapshot = compile('../src/components/allocations/AllocationPolicySnapshot.vue', { '../../utils/allocation-settings-format.js': format });
const id = '507f1f77bcf86cd799439011';
const policy = version => ({ id, name: `Policy ${version}`, version, createdAt: '2026-11-15T00:00:00.000Z', rows: [{ allocationId: id, parentId: null, nodeKind: 'GROUP', name: 'Root', basisPoints: 10000, depth: 0 }] });
const settle = async () => { await Vue.nextTick(); await new Promise(resolve => setTimeout(resolve, 30)); await Vue.nextTick(); };
const key = (element, value) => element.dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }));
test('Mounted Allocation dialogs preserve selection, container radii, Escape and focus restoration', async t => {
    let posts = 0; const details = [];
    const api = { context: async () => ({ hierarchyRevision: 2, lastVersion: 2, activePolicyId: null, activeVersion: null, activeHierarchyRevision: null, activationRevision: 0 }),
        active: async () => ({ policyState: { state: 'NONE', hierarchyRevision: 2, activeHierarchyRevision: null, activePolicyId: null, activeVersion: null }, policy: null }),
        detail: async version => { details.push(version); return policy(version); }, execute: async () => { posts++; throw new Error('Mutations forbidden in DOM regression'); } };
    const component = compile('../src/components/allocations/AllocationPolicyAdmin.vue', {
        vue: Vue, '@headlessui/vue': Headless, 'vue-router': { useRouter: () => ({ replace: async () => {} }) },
        '../../stores/auth.js': { useAuthStore: () => ({ user: { id, role: 'ADMIN' }, isAuthenticated: true, sessionEpoch: 1 }) },
        '../ui/AppSelect.vue': { default: select }, './AllocationPolicySnapshot.vue': { default: snapshot },
        '../../services/allocation-policy-admin.js': { ...service, policyAdminClient: api }, '../../services/allocation-policy-editor.js': editor,
        '../../utils/allocation-settings-format.js': format
    });
    const container = document.createElement('div'); document.body.append(container);
    const app = Vue.createApp(component, { hierarchy: { hierarchyRevision: 2, rows: [] }, versions: [policy(1), policy(2)], refresh: async () => {} });
    app.mount(container);
    try {
        await settle();
        function findSelect(vnode) {
            if (!vnode) return null;
            if (vnode.type === select) return vnode.component;
            if (vnode.component) return findSelect(vnode.component.subTree);
            for (const child of Array.isArray(vnode.children) ? vnode.children : []) { const found = findSelect(child); if (found) return found; }
            return null;
        }
        const mountedSelect = findSelect(app._instance.subTree);
        assert.ok(mountedSelect);
        assert.equal(mountedSelect.props.placeholder, 'Pilih version dari riwayat');
        assert.equal(mountedSelect.props.modelValue, '');
        assert.deepEqual(mountedSelect.props.options.map(option => option.value), ['1', '2']);
        const trigger = container.querySelector('#policy-activation-version button');
        assert.ok(trigger); assert.match(trigger.textContent, /Pilih version dari riwayat/);
        const review = [...container.querySelectorAll('button')].find(button => button.textContent.includes('Tinjau aktivasi'));
        assert.equal(review.disabled, true);
        trigger.click(); await settle();
        let list = document.querySelector('[role="listbox"]'); assert.ok(list);
        let options = [...list.querySelectorAll('[role="option"]')];
        assert.deepEqual(options.map(option => option.textContent.trim()), ['v1 · Policy 1', 'v2 · Policy 2']);
        assert.ok(options.every(option => option.getAttribute('aria-selected') === 'false'));
        assert.equal(list.querySelector('.lucide-check'), null);
        t.diagnostic(JSON.stringify({placeholder: mountedSelect.props.placeholder, modelValue: mountedSelect.props.modelValue, options: mountedSelect.props.options, renderedOptions: options.length, selected: list.querySelectorAll('[aria-selected="true"]').length, checkmarks: list.querySelectorAll('.lucide-check').length}));
        key(list, 'Home'); await settle(); key(list, 'Enter'); await settle();
        assert.match(trigger.textContent, /v1 · Policy 1/); assert.equal(review.disabled, false);
        assert.equal(posts, 0); assert.deepEqual(details, []);
        trigger.click(); await settle(); list = document.querySelector('[role="listbox"]');
        key(list, 'End'); await settle(); key(list, 'Enter'); await settle();
        assert.match(trigger.textContent, /v2 · Policy 2/); assert.equal(posts, 0);
        trigger.click(); await settle(); list = document.querySelector('[role="listbox"]');
        options = [...list.querySelectorAll('[role="option"]')];
        assert.equal(options[1].getAttribute('aria-selected'), 'true'); assert.ok(options[1].querySelector('.lucide-check'));
        key(list, 'Escape'); await settle();
        review.click(); await settle(); assert.deepEqual(details, [2]); assert.equal(posts, 0);
        assert.ok(document.body.textContent.includes('Konfirmasi aktivasi policy'));
        document.querySelector('button[aria-label="Tutup policy drawer"]').click(); await settle();
        const createTrigger = [...container.querySelectorAll('button')].find(button => button.textContent.trim() === 'Buat policy version');
        createTrigger.focus(); createTrigger.click(); await settle();
        const createForm = document.querySelector('.policy-create-form'); assert.ok(createForm);
        const assertSquare = (panel, footer) => {
            assert.match(panel.id, /^headlessui-dialog-panel-/);
            assert.ok(panel.closest('[role="dialog"]'));
            assert.ok(panel.classList.contains('bg-white'));
            assert.ok(![...panel.classList].some(name => name.startsWith('rounded-')));
            assert.equal(getComputedStyle(panel).borderRadius, '0px');
            assert.equal(getComputedStyle(panel.querySelector('header')).borderRadius, '0px');
            assert.equal(getComputedStyle(panel.querySelector(footer)).borderRadius, '0px');
        };
        assertSquare(document.querySelector('.policy-admin-drawer'), '.policy-create-actions');
        const dialog = document.querySelector('[role="dialog"]'); assert.ok(dialog.contains(document.activeElement));
        key(document.activeElement, 'Escape'); await settle();
        assert.equal(document.querySelector('.policy-create-form'), null);
        assert.equal(document.activeElement, createTrigger); assert.equal(posts, 0);
        const hierarchy = compile('../src/components/allocations/AllocationHierarchyAdmin.vue', {
            vue: Vue, '@headlessui/vue': Headless, 'vue-router': { useRouter: () => ({ replace: async () => {} }) },
            '../../stores/auth.js': { useAuthStore: () => ({ user: { id, role: 'ADMIN' }, isAuthenticated: true, sessionEpoch: 1 }) },
            '../ui/AppSelect.vue': { default: select },
            '../../services/allocation-hierarchy-admin.js': { ...hierarchyService, postHierarchyAttempt: async () => { throw new Error('Mutations forbidden'); } },
            '../../services/allocation-hierarchy-editor.js': hierarchyEditor
        });
        const hierarchyContainer = document.createElement('div'); document.body.append(hierarchyContainer);
        const hierarchyApp = Vue.createApp(hierarchy, { hierarchy: { hierarchyRevision: 2, rows: [{ id, name: 'Group', nodeKind: 'GROUP', parentId: null, status: 'ACTIVE', depth: 0, version: 1, description: '' }] }, refresh: async () => {} });
        hierarchyApp.mount(hierarchyContainer);
        try {
            for (const kind of ['GROUP', 'LEAF']) {
                const opener = [...hierarchyContainer.querySelectorAll('button')].find(button => button.textContent === `Create ${kind}`);
                opener.focus(); opener.click(); await settle();
                assertSquare(document.querySelector('.hierarchy-drawer'), '.hierarchy-drawer-actions');
                assert.equal(document.activeElement, document.querySelector('button[aria-label="Tutup drawer"]'));
                const parentTrigger = document.querySelector('#hierarchy-parent button'); assert.ok(parentTrigger);
                assert.match(parentTrigger.textContent, kind === 'GROUP' ? /ROOT \(tanpa parent\)/ : /Pilih parent GROUP/);
                parentTrigger.click(); await settle();
                const parentOptions = [...document.querySelectorAll('[role="option"]')];
                assert.deepEqual(parentOptions.map(option => option.textContent.trim()), kind === 'GROUP' ? ['ROOT (tanpa parent)', 'Group'] : ['Group']);
                key(document.querySelector('[role="listbox"]'), 'Escape'); await settle();
                if (kind === 'LEAF') key(document.activeElement, 'Escape');
                else document.querySelector('button[aria-label="Tutup drawer"]').click();
                await settle();
                assert.equal(document.querySelector('.hierarchy-drawer'), null);
                assert.equal(document.activeElement, opener);
            }
            hierarchyContainer.querySelector('#hierarchy-edit-node button').click(); await settle();
            document.querySelector('[role="option"]').click(); await settle();
            [...hierarchyContainer.querySelectorAll('button')].find(button => button.textContent === 'Edit Metadata').click(); await settle();
            assertSquare(document.querySelector('.hierarchy-drawer'), '.hierarchy-drawer-actions');
            assert.equal(document.querySelector('#hierarchy-name').value, 'Group');
            assert.equal(document.activeElement, document.querySelector('button[aria-label="Tutup drawer"]'));
            assert.equal(document.querySelector('.hierarchy-drawer').hasAttribute('tabindex'), false);
            t.diagnostic(JSON.stringify({ editInitialFocusTag: document.activeElement.tagName, editInitialFocusId: document.activeElement.id, panelFocused: document.activeElement === document.querySelector('.hierarchy-drawer') }));
            document.querySelector('button[aria-label="Tutup drawer"]').click(); await settle();
        } finally { hierarchyApp.unmount(); hierarchyContainer.remove(); }
    } finally { app.unmount(); container.remove(); dom.window.close(); }
});
