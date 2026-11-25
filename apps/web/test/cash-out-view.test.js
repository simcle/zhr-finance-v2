import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Vue from 'vue';
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc';
import { USER_ROLE } from '@zhr-finance/contracts';
import { ApiError } from '../src/services/api.js';
import { CashOutValidationError } from '../src/services/cash-out.js';
import { createCashOutRecovery } from '../src/services/cash-out-recovery.js';
import { allocationPathLabel } from '../src/services/cash-out-allocations.js';
import { buildCashOutReview } from '../src/utils/cash-out-review.js';
import { currentWibLocal, utcToWibLocal } from '../src/utils/cash-in-wib.js';
import { formatRupiahInput } from '../src/utils/rupiah-input.js';
import { formatRupiah } from '../src/utils/money.js';

// Compile the actual SFC script and template. A small Vue host renderer replaces
// the DOM, while only external I/O and shared selector/link components are stubbed.
const filename = new URL('../src/views/CashOutView.vue', import.meta.url);
const { descriptor, errors } = parse(readFileSync(filename, 'utf8'));
assert.deepEqual(errors, []);
const script = compileScript(descriptor, { id: 'cash-out-view-test' });
const template = compileTemplate({ source: descriptor.template.content, filename: filename.pathname,
    id: 'cash-out-view-test', compilerOptions: { mode: 'function', bindingMetadata: script.bindings } });
assert.deepEqual(template.errors, []);
const scriptCode = script.content.replace(/^import (.+) from ['"]([^'"]+)['"];?$/gm, (_match, bindings, source) => {
    if (bindings.startsWith('{')) {
        return `const ${bindings.replace(/\bas\b/g, ':')} = imports[${JSON.stringify(source)}];`;
    }
    return `const ${bindings} = imports[${JSON.stringify(source)}].default;`;
}).replace('export default', 'return');
const instantiate = new Function('imports', 'window', 'globalThis', scriptCode);
const renderTemplate = new Function('Vue', template.code)(Vue);
const USER = '507f1f77bcf86cd799439020';
const KEY = `zhr-finance:pending-cash-out:v1:${USER}`;
const ATTEMPT_KEY = '123e4567-e89b-42d3-a456-426614174000';
const originalPayload = () => ({ accountId: '507f1f77bcf86cd799439011', allocationId: '507f1f77bcf86cd799439014',
    amount: 100000, transactionAt: '2026-11-13T03:30:12.345Z', description: 'Original expense', idempotencyKey: ATTEMPT_KEY });

// runtime-dom's text v-model checks these browser types even on a custom host.
const originalDocument = globalThis.Document, originalShadowRoot = globalThis.ShadowRoot;
globalThis.Document ??= class TestDocument {};
globalThis.ShadowRoot ??= class TestShadowRoot {};
after(() => {
    if (originalDocument === undefined) delete globalThis.Document; else globalThis.Document = originalDocument;
    if (originalShadowRoot === undefined) delete globalThis.ShadowRoot; else globalThis.ShadowRoot = originalShadowRoot;
});

function hostNode(type, text = '') {
    return { scrollCalls: [], focusCalls: [], scrollIntoView(options) { this.scrollCalls.push(options); }, focus(options) { this.focusCalls.push(options); }, type, tagName: type.toUpperCase(), text, children: [], parent: null, props: {}, listeners: {},
        getRootNode() { let root = this; while (root.parent) root = root.parent; return root; },
        addEventListener(name, callback) { this.listeners[name] = callback; },
        removeEventListener(name) { delete this.listeners[name]; } };
}
const renderer = Vue.createRenderer({
    createElement: type => hostNode(type), createText: text => hostNode('#text', text), createComment: text => hostNode('#comment', text),
    insert(node, parent, anchor = null) {
        if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1);
        const index = anchor ? parent.children.indexOf(anchor) : -1;
        parent.children.splice(index < 0 ? parent.children.length : index, 0, node); node.parent = parent;
    },
    remove(node) { if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1); node.parent = null; },
    setText(node, text) { node.text = text; }, setElementText(node, text) { node.text = text; node.children = []; },
    parentNode: node => node.parent, nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
    patchProp(node, key, _old, value) { node.props[key] = value; }
});
const content = node => node.type === '#comment' ? '' : node.text + node.children.map(content).join(' ');
function find(node, predicate) {
    if (predicate(node)) return node;
    for (const child of node.children) { const result = find(child, predicate); if (result) return result; }
    return null;
}
async function flush() { await Promise.resolve(); await Promise.resolve(); await Vue.nextTick(); }

async function harness(options = {}) {
    const storageData = new Map(), calls = { posts: [], accounts: 0, allocations: 0, uuid: 0, invalidations: 0, navigation: [] };
    if (options.pending) storageData.set(KEY, JSON.stringify({ userId: USER, payload: options.pending }));
    if (options.guard) storageData.set(`${KEY}:guard`, options.guard);
    const initial = new Map(storageData);
    const auth = Vue.reactive({ user: { id: USER, role: options.role ?? 'ADMIN' }, isAuthenticated: true,
        invalidateSession() { calls.invalidations++; this.isAuthenticated = false; this.user = null; } });
    const router = { async replace(target) {
        calls.navigation.push(target);
        if (options.navigation === 'throw') throw new Error('Navigation failed');
        if (options.navigation === 'failure') return { type: 4 };
    } };
    const selector = Vue.defineComponent({ props: ['modelValue', 'options', 'disabled', 'label'], setup: props => () =>
        Vue.h('div', { 'data-selector': props.label, 'data-disabled': props.disabled },
            props.options.find(option => option.value === props.modelValue)?.label ?? 'Select option') });
    const imports = {
        vue: Vue,
        'vue-router': { RouterLink: { props: ['to'], setup: (_props, { slots }) => () => Vue.h('a', {}, slots.default?.()) }, useRouter: () => router, useRoute: () => ({ fullPath: '/cash-out' }) },
        'lucide-vue-next': { LoaderCircle: () => Vue.h('span') }, '@zhr-finance/contracts': { USER_ROLE },
        '../components/ui/AppSelect.vue': { default: selector },
        '../components/ui/AppRupiahInput.vue': { default: { props: ['modelValue','disabled'], setup: p => () => Vue.h('input', { 'data-amount': true, value: formatRupiahInput(p.modelValue), disabled:p.disabled }) } },
        '../components/ui/AppDateTimePicker.vue': { default: { props: ['modelValue','disabled','invalid'], emits:['update:modelValue'], setup:(p,{emit})=>()=>Vue.h('button',{'data-datetime':true,disabled:p.disabled,onClick:()=>emit('update:modelValue','2026-11-25T11:00')},p.modelValue) } }, '../stores/auth.js': { useAuthStore: () => auth },
        '../services/api.js': { ApiError },
        '../services/cash-out.js': { CashOutValidationError, postCashOut: async payload => {
            calls.posts.push(structuredClone(payload));
            assert.ok(storageData.has(KEY), 'Pending payload must exist before dispatch');
            assert.equal(storageData.get(`${KEY}:guard`), 'dispatching');
            if (options.postError) throw options.postError;
            return { id: '507f1f77bcf86cd799439030' };
        } },
        '../services/cash-out-recovery.js': { createCashOutRecovery },
        '../services/cash-out-accounts.js': { listActiveCashOutAccounts: async () => {
            calls.accounts++; return [{ id: originalPayload().accountId, status: 'ACTIVE', code: 'BANK', name: 'Known account', type: 'BANK' }];
        } },
        '../services/cash-out-allocations.js': { allocationPathLabel, listActiveCashOutAllocations: async () => {
            calls.allocations++; return [{ id: originalPayload().allocationId, name: 'Known leaf', path: [{ id: '507f1f77bcf86cd799439040', name: 'Known group' }, { id: originalPayload().allocationId, name: 'Known leaf' }] }];
        } },
        '../utils/cash-in-wib.js': { currentWibLocal, utcToWibLocal }, '../utils/cash-out-review.js': { buildCashOutReview }, '../utils/money.js': { formatRupiah }
    };
    const component = instantiate(imports, { sessionStorage: {
        getItem: key => storageData.get(key) ?? null,
        setItem: (key, value) => { if (options.initialStorageFailure && key === KEY) throw new Error('Quota exceeded'); storageData.set(key, value); },
        removeItem: key => storageData.delete(key)
    } }, { crypto: { randomUUID: () => { calls.uuid++; return ATTEMPT_KEY; } } });
    component.render = renderTemplate;
    const root = hostNode('root'), vnode = Vue.createVNode(component);
    renderer.render(vnode, root); await flush();
    const state = vnode.component.setupState;
    return { root, state, calls, storageData, initial, auth,
        text: () => content(root),
        button: label => find(root, node => node.type === 'button' && content(node).trim() === label),
        async click(label) { const button = this.button(label); assert.ok(button, `Missing ${label} button`); await button.props.onClick(); await flush(); },
        fill() { Object.assign(state.form, { accountId: originalPayload().accountId, allocationId: originalPayload().allocationId,
            amount: '100000', transactionLocal: '2026-11-13T10:30', description: 'New expense' }); },
        async review() { const form = find(root, node => node.type === 'form'); assert.ok(form); form.props.onSubmit({ preventDefault() {} }); await flush(); },
        close() { renderer.render(null, root); }
    };
}

async function withView(options, run) { const view = await harness(options); try { await run(view); } finally { view.close(); } }

test('A/B restored pending renders original debit IDs, Rupiah, precise WIB time and description without selector loading', async () => {
    const pending = originalPayload();
    await withView({ pending }, async view => {
        assert.match(view.text(), /Physical Account ID/); assert.ok(view.text().includes(pending.accountId));
        assert.match(view.text(), /Allocation LEAF ID/); assert.ok(view.text().includes(pending.allocationId));
        assert.ok(view.text().includes(formatRupiah(pending.amount)));
        assert.ok(view.text().includes('2026-11-13 10:30:12.345 WIB')); assert.ok(view.text().includes(pending.description));
        assert.ok(!view.text().includes(pending.idempotencyKey)); assert.ok(!view.text().includes('Known account'));
        assert.deepEqual(view.state.pendingAttempt, pending); assert.deepEqual([...view.storageData], [...view.initial]);
        assert.equal(view.calls.accounts, 0); assert.equal(view.calls.allocations, 0); assert.equal(view.calls.posts.length, 0); assert.equal(view.calls.uuid, 0);
    });
});
test('A empty pending description uses safe placeholder and text is escaped by Vue', async () => {
    await withView({ pending: { ...originalPayload(), description: null } }, async view => { assert.match(view.text(), /Description\s+—/); });
    await withView({ pending: { ...originalPayload(), description: '<script>unsafe</script>' } }, async view => {
        assert.ok(view.text().includes('<script>unsafe</script>')); assert.equal(find(view.root, node => node.type === 'script'), null);
    });
});
for (const mode of ['pending', 'dispatching', 'confirmed']) test(`C ${mode} recovery hides normal form, misleading empty/select labels and duplicate alerts`, async () => {
    await withView(mode === 'pending' ? { pending: originalPayload() } : { pending: originalPayload(), guard: mode }, async view => {
        assert.equal(view.state.formLocked, true); assert.equal(find(view.root, node => node.type === 'form'), null);
        assert.equal(find(view.root, node => node.props['data-selector']), null);
        assert.ok(!view.text().includes('Select option')); assert.ok(!view.text().includes('Tidak ada rekening')); assert.ok(!view.text().includes('Tidak ada Allocation'));
        assert.equal(view.calls.accounts + view.calls.allocations, 0); assert.match(view.text(), /Transaction History/);
        const alerts = []; const collect = node => { if (node.props.role === 'alert') alerts.push(node); node.children.forEach(collect); }; collect(view.root);
        assert.equal(alerts.length, 1); assert.equal(!!view.button('Retry Same Attempt'), mode === 'pending');
    });
});
test('D VIEWER cannot review, confirm or retry through actual Vue handlers', async () => {
    await withView({ role: 'VIEWER', pending: originalPayload() }, async view => {
        assert.equal(view.state.canPost, false); assert.equal(find(view.root, node => node.type === 'form'), null);
        assert.match(view.text(), /ADMIN dan FINANCE/);
        view.fill(); view.state.reviewPosting();
        // Even with a forged preview, the handler's authorization check prevents dispatch.
        view.state.preview = { ...originalPayload() }; await view.state.confirmPosting(); await view.state.retryPending();
        assert.equal(view.calls.posts.length, 0); assert.equal(view.calls.uuid, 0); assert.equal(view.calls.accounts + view.calls.allocations, 0);
        assert.deepEqual([...view.storageData], [...view.initial]);
    });
});
test('E actual Edit button preserves every input and performs no storage/API operations', async () => {
    await withView({}, async view => {
        view.fill(); const before = structuredClone(Vue.toRaw(view.state.form)); await view.review(); assert.ok(view.state.preview);
        await view.click('Edit'); assert.equal(view.state.preview, null); assert.deepEqual(Vue.toRaw(view.state.form), before);
        assert.equal(find(view.root, node => node.props.id === 'cash-out-amount').props.value, formatRupiahInput(before.amount));
        assert.equal(content(find(view.root, node => node.props.id === 'cash-out-date')), before.transactionLocal);
        assert.equal(find(view.root, node => node.props.id === 'cash-out-description').value, before.description);
        assert.equal(view.calls.uuid, 0); assert.equal(view.calls.posts.length, 0); assert.equal(view.storageData.size, 0);
    });
});
for (const role of ['ADMIN', 'FINANCE']) test(`F ${role} generates UUID only on new confirmation; review/edit do not dispatch`, async () => {
    await withView({ role }, async view => {
        assert.equal(view.state.form.accountId, ''); assert.equal(view.state.form.allocationId, '');
        view.fill(); await view.review(); assert.equal(view.calls.uuid, 0); await view.click('Edit'); await view.review(); assert.equal(view.calls.uuid, 0);
        await view.click('Confirm & Post Cash Out'); assert.equal(view.calls.uuid, 1); assert.equal(view.calls.posts.length, 1);
        assert.equal(view.calls.posts[0].idempotencyKey, ATTEMPT_KEY); assert.equal(view.calls.navigation[0].name, 'financial-transaction-detail');
        await view.state.confirmPosting(); assert.equal(view.calls.uuid, 1); assert.equal(view.calls.posts.length, 1);
    });
});
test('G actual 401 wiring invalidates auth and redirects login without losing original pending', async () => {
    await withView({ postError: new ApiError(401, 'UNAUTHORIZED', 'Expired') }, async view => {
        view.fill(); await view.review(); await view.click('Confirm & Post Cash Out');
        assert.equal(view.calls.invalidations, 1); assert.equal(view.auth.isAuthenticated, false);
        assert.deepEqual(view.calls.navigation, [{ name: 'login', query: { redirect: '/cash-out' } }]);
        assert.deepEqual(JSON.parse(view.storageData.get(KEY)).payload, view.calls.posts[0]);
        await view.state.retryPending(); assert.equal(view.calls.posts.length, 1);
    });
});
for (const navigation of ['throw', 'failure']) test(`H 401 login navigation ${navigation} keeps session invalidated and disallows repost`, async () => {
    await withView({ postError: new ApiError(401, 'UNAUTHORIZED', 'Expired'), navigation }, async view => {
        view.fill(); await view.review(); await view.click('Confirm & Post Cash Out');
        assert.equal(view.calls.invalidations, 1); assert.equal(view.auth.isAuthenticated, false); assert.equal(view.state.canPost, false);
        assert.match(view.text(), /Sesi berakhir/); assert.equal(find(view.root, node => node.type === 'form'), null);
        await view.state.confirmPosting(); await view.state.retryPending(); assert.equal(view.calls.posts.length, 1); assert.equal(view.calls.uuid, 1);
        assert.deepEqual(JSON.parse(view.storageData.get(KEY)).payload, view.calls.posts[0]);
    });
});
test('I initial pending setItem failure blocks before HTTP dispatch', async () => {
    await withView({ initialStorageFailure: true }, async view => {
        view.fill(); await view.review(); await view.click('Confirm & Post Cash Out');
        assert.equal(view.state.blocked, true); assert.equal(view.calls.posts.length, 0); assert.equal(view.storageData.size, 0);
        assert.match(view.text(), /Penyimpanan sesi/); assert.equal(find(view.root, node => node.type === 'form'), null);
        await view.state.retryPending(); assert.equal(view.calls.posts.length, 0);
    });
});
test('J explicit retry sends the exact restored payload/key without catalogs or UUID generation', async () => {
    const pending = originalPayload();
    await withView({ pending, postError: new TypeError('Network failed') }, async view => {
        assert.equal(view.calls.posts.length, 0); await view.click('Retry Same Attempt'); await view.click('Retry Same Attempt');
        assert.deepEqual(view.calls.posts, [pending, pending]); assert.deepEqual(view.state.pendingAttempt, pending);
        assert.deepEqual(JSON.parse(view.storageData.get(KEY)).payload, pending);
        assert.equal(view.calls.uuid, 0); assert.equal(view.calls.accounts + view.calls.allocations, 0);
    });
});


test('Enterprise controls preserve formatted amount, draft date and exact six-field payload',async()=>withView({},async view=>{
 view.fill();await flush();assert.equal(find(view.root,n=>n.props['data-amount']).props.value,'100.000');
 assert.ok(view.state.accountOptions.every(option=>option.value!==''));assert.ok(view.state.allocationOptions.every(option=>option.value!==''));
 find(view.root,n=>n.props['data-datetime']).props.onClick();await flush();assert.equal(view.state.form.transactionLocal,'2026-11-25T11:00');assert.equal(view.calls.posts.length,0);
 await view.review();assert.equal(view.state.preview.transactionAt,'2026-11-25T04:00:00.000Z');assert.equal(view.state.preview.amount,100000);
 await view.click('Confirm & Post Cash Out');assert.deepEqual(Object.keys(view.calls.posts[0]).sort(),['accountId','allocationId','amount','transactionAt','description','idempotencyKey'].sort());assert.equal(view.calls.posts[0].amount,100000);
}));
test('Empty optional description hides review row without fabricating balance data',async()=>withView({},async view=>{
 view.fill();view.state.form.description='';await view.review();
 const review=find(view.root,n=>typeof n.props.class==='string'&&n.props.class.split(' ').includes('cash-out-review'));
 assert.ok(review);assert.doesNotMatch(content(review),/Description/);assert.match(view.text(),/Backend memvalidasi/);assert.doesNotMatch(view.text(),/Rp0/);
}));


test('Cash Out Review scrolls once after render and focuses confirmation without extra scroll',async()=>withView({},async view=>{
 assert.equal(view.state.confirmationPanel,null);view.fill();view.state.reviewPosting();assert.equal(view.state.confirmationPanel,null);await flush();
 const panel=view.state.confirmationPanel;assert.deepEqual(panel.scrollCalls,[{behavior:'smooth',block:'start'}]);assert.deepEqual(view.state.confirmationHeading.focusCalls,[{preventScroll:true}]);
 view.state.reviewPosting();await flush();assert.equal(panel.scrollCalls.length,1);
 const before={...view.state.form};await view.click('Edit');assert.deepEqual({...view.state.form},before);assert.equal(panel.scrollCalls.length,1);
}));
test('Invalid review and catalog refresh never create confirmation scroll',async()=>withView({},async view=>{
 view.fill();view.state.form.allocationId='';await view.review();assert.equal(view.state.confirmationPanel,null);assert.ok(view.state.fieldErrors.allocationId);
 await view.state.loadAccounts();await view.state.loadAllocations();assert.equal(view.state.confirmationPanel,null);
}));
test('Reduced motion uses auto; cancelled Cash Out review does not scroll',async()=>withView({},async view=>{
 view.fill();await view.review();const panel=view.state.confirmationPanel;panel.scrollCalls=[];panel.ownerDocument={defaultView:{matchMedia:()=>({matches:true})}};
 await view.state.scrollToConfirmation(view.state.preview);assert.deepEqual(panel.scrollCalls,[{behavior:'auto',block:'start'}]);
 panel.scrollCalls=[];const old=view.state.preview;view.state.preview=null;await view.state.scrollToConfirmation(old);assert.deepEqual(panel.scrollCalls,[]);
}));
test('LEAF path appears only inside selector before review; selection and review identity remain intact',async()=>withView({},async view=>{
 view.fill();await flush();const label=allocationPathLabel(view.state.selectedAllocation);
 assert.equal(view.text().split(label).length-1,1);
 const id=view.state.form.allocationId;await view.review();assert.equal(view.state.preview.allocationId,id);
 const review=find(view.root,n=>typeof n.props.class==='string'&&n.props.class.split(' ').includes('cash-out-review'));
 assert.ok(content(review).includes(label));
}));
test('Cash Out scroll margin includes sticky topbar and gap',()=>{
 assert.match(descriptor.styles[0].content,/scroll-margin-top: calc\(var\(--navbar-height\) \+ var\(--space-4\)\)/);
});
