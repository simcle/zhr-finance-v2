import { estimateReallocationBalances } from '../src/services/allocation-balances.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Vue from 'vue';
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc';
import { USER_ROLE } from '@zhr-finance/contracts';
import { ApiError } from '../src/services/api.js';
import { ReallocationValidationError } from '../src/services/reallocation.js';
import { createReallocationRecovery } from '../src/services/reallocation-recovery.js';
import { allocationPathLabel } from '../src/services/cash-out-allocations.js';
import { buildReallocationReview } from '../src/utils/reallocation-review.js';
import { currentWibLocal, utcToWibLocal } from '../src/utils/cash-in-wib.js';
import { formatRupiahInput } from '../src/utils/rupiah-input.js';
import { formatRupiah } from '../src/utils/money.js';

// Compile the actual SFC script and template. A small Vue host renderer replaces
// the DOM, while only external I/O and shared selector/link components are stubbed.
const filename = new URL('../src/views/ReallocationView.vue', import.meta.url);
const { descriptor, errors } = parse(readFileSync(filename, 'utf8'));
assert.deepEqual(errors, []);
const script = compileScript(descriptor, { id: 'reallocation-view-test' });
const template = compileTemplate({ source: descriptor.template.content, filename: filename.pathname,
    id: 'reallocation-view-test', compilerOptions: { mode: 'function', bindingMetadata: script.bindings } });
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
const KEY = `zhr-finance:pending-reallocation:v1:${USER}`;
const ATTEMPT_KEY = '123e4567-e89b-42d3-a456-426614174000';
const originalPayload = () => ({ sourceAllocationId: '507f1f77bcf86cd799439011', destinationAllocationId: '507f1f77bcf86cd799439014',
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
    return { scrollCalls:[],focusCalls:[],scrollIntoView(options){this.scrollCalls.push(options);},focus(options){this.focusCalls.push(options);}, type, tagName: type.toUpperCase(), text, children: [], parent: null, props: {}, listeners: {},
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
    const storageData = new Map(), calls = { posts: [], balances: [], accounts: 0, allocations: 0, uuid: 0, invalidations: 0, navigation: [] };
    if (options.pending) storageData.set(KEY, JSON.stringify({ userId: USER, payload: options.pending }));
    if (options.guard) storageData.set(`${KEY}:guard`, options.guard);
    const initial = new Map(storageData);
    const auth = Vue.reactive({ user: { id: USER, role: options.role ?? 'ADMIN' }, isAuthenticated: true, sessionEpoch: 1,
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
        'vue-router': { RouterLink: { props: ['to'], setup: (_props, { slots }) => () => Vue.h('a', {}, slots.default?.()) }, useRouter: () => router, useRoute: () => ({ fullPath: '/reallocation' }) },
        'lucide-vue-next': { LoaderCircle: () => Vue.h('span') }, '@zhr-finance/contracts': { USER_ROLE },
        '../components/ui/AppSelect.vue': { default: selector }, '../components/ui/AppDateTimePicker.vue':{default:{props:['modelValue','disabled','invalid'],emits:['update:modelValue'],setup:(p,{emit})=>()=>Vue.h('button',{'data-datetime':true,disabled:p.disabled,'aria-invalid':p.invalid,onClick:()=>emit('update:modelValue','2026-11-25T11:00')},p.modelValue)}}, '../components/ui/AppRupiahInput.vue': {default:{props:['modelValue','disabled'],setup:p=>()=>Vue.h('input',{'data-amount':true,value:formatRupiahInput(p.modelValue),disabled:p.disabled})}}, '../stores/auth.js': { useAuthStore: () => auth },
        '../services/api.js': { ApiError },
        '../services/reallocation.js': { ReallocationValidationError, postReallocation: async payload => {
            calls.posts.push(structuredClone(payload));
            assert.ok(storageData.has(KEY), 'Pending payload must exist before dispatch');
            assert.equal(storageData.get(`${KEY}:guard`), 'dispatching');
            if (options.postHook) return options.postHook(payload);
            if (options.postError) throw options.postError;
            return { id: '507f1f77bcf86cd799439030' };
        } },
        '../services/allocation-balances.js': { estimateReallocationBalances, readAllocationBalances: async (source, destination) => {
            calls.balances.push([source, destination]);
            if (options.balanceHook) return options.balanceHook(source, destination);
            if (options.balanceError) throw options.balanceError;
            return { items: [{ allocationId: source, balance: options.sourceBalance ?? 200000 }, { allocationId: destination, balance: options.destinationBalance ?? 23000 }], snapshotAt: '2026-11-20T01:00:00.000Z' };
        } },
        '../services/reallocation-recovery.js': { createReallocationRecovery },
        '../services/cash-out-allocations.js': { allocationPathLabel, listActiveCashOutAllocations: async () => {
            calls.allocations++; if (options.catalogError) throw options.catalogError; return [{ id: originalPayload().sourceAllocationId, name: 'Source', path: [{id: originalPayload().sourceAllocationId, name: 'Source'}] }, { id: originalPayload().destinationAllocationId, name: 'Known leaf', path: [{ id: '507f1f77bcf86cd799439040', name: 'Known group' }, { id: originalPayload().destinationAllocationId, name: 'Known leaf' }] }];
        } },
        '../utils/cash-in-wib.js': { currentWibLocal, utcToWibLocal }, '../utils/reallocation-review.js': { buildReallocationReview }, '../utils/money.js': { formatRupiah }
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
        fill() { Object.assign(state.form, { sourceAllocationId: originalPayload().sourceAllocationId, destinationAllocationId: originalPayload().destinationAllocationId,
            amount: '100000', transactionLocal: '2026-11-13T10:30', description: 'New expense' }); },
        async review() { const form = find(root, node => node.type === 'form'); assert.ok(form); await form.props.onSubmit({ preventDefault() {} }); await flush(); },
        close() { renderer.render(null, root); }
    };
}

async function withView(options, run) { const view = await harness(options); try { await run(view); } finally { view.close(); } }

test('A/B restored pending renders original debit IDs, Rupiah, precise WIB time and description without selector loading', async () => {
    const pending = originalPayload();
    await withView({ pending }, async view => {
        assert.match(view.text(), /Allocation LEAF Sumber ID/); assert.ok(view.text().includes(pending.sourceAllocationId));
        assert.match(view.text(), /Allocation LEAF Tujuan ID/); assert.ok(view.text().includes(pending.destinationAllocationId));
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
        assert.ok(!view.text().includes('Select option'));  assert.ok(!view.text().includes('Tidak ada Allocation'));
        assert.equal(view.calls.accounts + view.calls.allocations, 0); assert.match(view.text(), /Transaction History/);
        const alerts = []; const collect = node => { if (node.props.role === 'alert') alerts.push(node); node.children.forEach(collect); }; collect(view.root);
        assert.equal(alerts.length, 1); assert.equal(!!view.button('Retry Same Attempt'), mode === 'pending');
    });
});
test('D VIEWER cannot review, confirm or retry through actual Vue handlers', async () => {
    await withView({ role: 'VIEWER', pending: originalPayload() }, async view => {
        assert.equal(view.state.canPost, false); assert.equal(find(view.root, node => node.type === 'form'), null);
        assert.match(view.text(), /ADMIN dan FINANCE/);
        view.fill(); await view.state.reviewPosting();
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
        assert.equal(find(view.root, node => node.props.id === 'reallocation-amount').props.value, formatRupiahInput(before.amount));
        assert.equal(content(find(view.root, node => node.props.id === 'reallocation-date')), before.transactionLocal);
        assert.equal(find(view.root, node => node.props.id === 'reallocation-description').value, before.description);
        assert.equal(view.calls.uuid, 0); assert.equal(view.calls.posts.length, 0); assert.equal(view.storageData.size, 0);
    });
});
for (const role of ['ADMIN', 'FINANCE']) test(`F ${role} generates UUID only on new confirmation; review/edit do not dispatch`, async () => {
    await withView({ role }, async view => {
        assert.equal(view.state.form.sourceAllocationId, ''); assert.equal(view.state.form.destinationAllocationId, '');
        view.fill(); await view.review(); assert.equal(view.calls.uuid, 0); await view.click('Edit'); await view.review(); assert.equal(view.calls.uuid, 0);
        await view.click('Confirm & Post Reallocation'); assert.equal(view.calls.uuid, 1); assert.equal(view.calls.posts.length, 1);
        assert.equal(view.calls.posts[0].idempotencyKey, ATTEMPT_KEY); assert.equal(view.calls.navigation[0].name, 'financial-transaction-detail');
        await view.state.confirmPosting(); assert.equal(view.calls.uuid, 1); assert.equal(view.calls.posts.length, 1);
    });
});
test('G actual 401 wiring invalidates auth and redirects login without losing original pending', async () => {
    await withView({ postError: new ApiError(401, 'UNAUTHORIZED', 'Expired') }, async view => {
        view.fill(); await view.review(); await view.click('Confirm & Post Reallocation');
        assert.equal(view.calls.invalidations, 1); assert.equal(view.auth.isAuthenticated, false);
        assert.deepEqual(view.calls.navigation, [{ name: 'login', query: { redirect: '/reallocation' } }]);
        assert.deepEqual(JSON.parse(view.storageData.get(KEY)).payload, view.calls.posts[0]);
        await view.state.retryPending(); assert.equal(view.calls.posts.length, 1);
    });
});
for (const navigation of ['throw', 'failure']) test(`H 401 login navigation ${navigation} keeps session invalidated and disallows repost`, async () => {
    await withView({ postError: new ApiError(401, 'UNAUTHORIZED', 'Expired'), navigation }, async view => {
        view.fill(); await view.review(); await view.click('Confirm & Post Reallocation');
        assert.equal(view.calls.invalidations, 1); assert.equal(view.auth.isAuthenticated, false); assert.equal(view.state.canPost, false);
        assert.match(view.text(), /Sesi berakhir/); assert.equal(find(view.root, node => node.type === 'form'), null);
        await view.state.confirmPosting(); await view.state.retryPending(); assert.equal(view.calls.posts.length, 1); assert.equal(view.calls.uuid, 1);
        assert.deepEqual(JSON.parse(view.storageData.get(KEY)).payload, view.calls.posts[0]);
    });
});
test('I initial pending setItem failure blocks before HTTP dispatch', async () => {
    await withView({ initialStorageFailure: true }, async view => {
        view.fill(); await view.review(); await view.click('Confirm & Post Reallocation');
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

test('Review identifies both paths and explicitly marks failed balance reads unavailable without inferred values', async () => {
    await withView({balanceError: new TypeError('network')}, async view => {
        view.fill(); await view.review();
        assert.match(view.text(), /Source/); assert.match(view.text(), /Known group \/ Known leaf/);
        assert.match(view.text(), /sebelum\/sesudah.*tidak tersedia/);
        assert.match(view.text(), /Rekening fisik tidak berubah/);
        assert.equal(view.calls.posts.length, 0); assert.equal(view.calls.uuid, 0);
    });
});
test('Same source and destination fails field validation before UUID or posting', async () => {
    await withView({}, async view => {
        view.fill(); view.state.form.destinationAllocationId = view.state.form.sourceAllocationId;
        await view.review(); assert.equal(view.state.preview, null);
        assert.match(view.state.fieldErrors.destinationAllocationId, /berbeda/);
        assert.equal(view.calls.posts.length, 0); assert.equal(view.calls.uuid, 0);
    });
});
test('Catalog load failure blocks review and creates no intent', async () => {
    await withView({catalogError: new ApiError(502, 'INVALID_RESPONSE', 'Bad catalog')}, async view => {
        view.fill(); await view.review(); assert.equal(view.state.preview, null);
        assert.match(view.text(), /Gagal memuat seluruh katalog/);
        assert.equal(view.calls.uuid, 0); assert.equal(view.calls.posts.length, 0);
    });
});
test('Definitive 409 requires explicit catalog refresh before a new review and never auto-posts', async () => {
    await withView({postError: new ApiError(409, 'CONFLICT', 'Changed')}, async view => {
        view.fill(); await view.review(); await view.click('Confirm & Post Reallocation');
        assert.equal(view.state.catalogRequiresRefresh, true); assert.equal(view.calls.posts.length, 1);
        await view.review(); assert.equal(view.state.preview, null);
        await view.click('Refresh Allocations'); assert.equal(view.state.catalogRequiresRefresh, false);
        assert.equal(view.calls.posts.length, 1); await view.review(); assert.ok(view.state.preview);
    });
});
for (const change of ['unmount', 'relogin']) test(`Late 401 after ${change} cannot invalidate a newer or inactive view session`, async () => {
    let reject;
    await withView({postHook: () => new Promise((_resolve, fail) => { reject = fail; })}, async view => {
        view.fill(); await view.review(); const posting = view.state.confirmPosting();
        await flush(); assert.equal(view.calls.posts.length, 1);
        if (change === 'unmount') view.close(); else view.auth.sessionEpoch++;
        reject(new ApiError(401, 'UNAUTHORIZED', 'Old session')); await posting;
        assert.equal(view.calls.invalidations, 0); assert.equal(view.calls.navigation.length, 0);
        await view.state.retryPending(); assert.equal(view.calls.posts.length, 1);
    });
});
test('Confirmed success displays transaction identity and hides posting form while navigation completes', async () => {
    await withView({}, async view => {
        view.fill(); await view.review(); await view.click('Confirm & Post Reallocation');
        assert.match(view.text(), /Reallocation berhasil diposting/);
        assert.match(view.text(), /507f1f77bcf86cd799439030/);
        assert.equal(find(view.root, node => node.type === 'form'), null);
        assert.equal(view.state.formLocked, true);
        view.state.preview = originalPayload(); await view.state.confirmPosting();
        assert.equal(view.calls.posts.length, 1);
    });
});

test('Authoritative pair is refreshed before review and estimates remain outside exact posting payload',async()=>{
    await withView({},async view=>{
        view.fill(); await flush(); const reads=view.calls.balances.length;
        await view.review(); assert.equal(view.calls.balances.length,reads+1);
        assert.deepEqual(view.state.reviewEstimate,{sourceBefore:200000,sourceAfter:100000,destinationBefore:23000,destinationAfter:123000});
        assert.match(view.text(),/Snapshot|snapshot/);assert.match(view.text(),/bukan reservasi/);
        await view.click('Confirm & Post Reallocation');
        assert.deepEqual(Object.keys(view.calls.posts[0]).sort(),['sourceAllocationId','destinationAllocationId','amount','transactionAt','description','idempotencyKey'].sort());
    });
});
test('Insufficient snapshot source balance prevents new review and displays guidance',async()=>{
    await withView({sourceBalance:5000},async view=>{
        view.fill();await view.review();assert.equal(view.state.preview,null);
        assert.match(view.text(),/tidak mencukupi/);assert.equal(view.calls.posts.length,0);assert.equal(view.calls.uuid,0);
    });
});
test('Ineligible balance target requires catalog refresh, not submission',async()=>{
    await withView({balanceError:new ApiError(409,'ALLOCATION_NOT_ELIGIBLE','Changed')},async view=>{
        view.fill();await flush();await view.review();assert.equal(view.state.preview,null);assert.equal(view.state.catalogRequiresRefresh,true);assert.equal(view.calls.posts.length,0);
    });
});
test('Restored retry does not read balances or require a balance API',async()=>{
    const pending=originalPayload();await withView({pending,postError:new TypeError('network'),balanceError:new Error('Unavailable')},async view=>{
        assert.equal(view.calls.balances.length,0);await view.click('Retry Same Attempt');
        assert.equal(view.calls.balances.length,0);assert.deepEqual(view.calls.posts,[pending]);
    });
});
test('Late balance response from a different pair cannot publish stale data',async()=>{
    let complete;await withView({balanceHook:(source,destination)=>new Promise(resolve=>{complete=()=>resolve({items:[{allocationId:source,balance:999},{allocationId:destination,balance:11}],snapshotAt:'2026-11-20T01:00:00.000Z'});})},async view=>{
        view.fill();assert.equal(view.calls.balances.length,1);const old=complete;
        view.state.form.destinationAllocationId='';old();await flush();assert.equal(view.state.balanceSnapshot,null);assert.equal(view.state.destinationBalance,undefined);
    });
});
test('Review balance request 401 invalidates session and prevents UUID/HTTP posting',async()=>{
    await withView({balanceError:new ApiError(401,'UNAUTHORIZED','Expired')},async view=>{
        view.fill();await flush();await view.state.reviewPosting();assert.equal(view.auth.isAuthenticated,false);assert.equal(view.calls.invalidations,1);assert.equal(view.calls.posts.length,0);assert.equal(view.calls.uuid,0);
    });
});
test('Read-only 401 from an old session cannot log out a newer same-user login',async()=>{
    let reject;await withView({balanceHook:()=>new Promise((_resolve,fail)=>{reject=fail;})},async view=>{
        view.fill();view.auth.sessionEpoch++;reject(new ApiError(401,'UNAUTHORIZED','Old session'));await flush();
        assert.equal(view.calls.invalidations,0);assert.equal(view.state.balanceSnapshot,null);assert.equal(view.calls.posts.length,0);
    });
});
test('Review is frozen while balances refresh and a second review does not dispatch',async()=>{
    const complete=[];await withView({balanceHook:(source,destination)=>new Promise(resolve=>{complete.push(()=>resolve({items:[{allocationId:source,balance:200000},{allocationId:destination,balance:23000}],snapshotAt:'2026-11-20T01:00:00.000Z'}));})},async view=>{
        view.fill();const reviewing=view.state.reviewPosting();assert.equal(view.state.formLocked,true);const count=view.calls.balances.length;
        await view.state.reviewPosting();assert.equal(view.calls.balances.length,count);assert.equal(view.calls.uuid,0);assert.equal(view.calls.posts.length,0);
        complete.forEach(fn=>fn());await reviewing;assert.ok(view.state.preview);
    });
});


test('Enterprise review preserves formatted display, integer payload and scrolls once after balances',async()=>withView({},async view=>{
 view.fill();await flush();assert.equal(find(view.root,n=>n.props['data-amount']).props.value,'100.000');
 assert.ok(view.state.allocationOptions.every(option=>option.value!==''));
 await view.review();const panel=view.state.confirmationPanel;assert.deepEqual(panel.scrollCalls,[{behavior:'smooth',block:'start'}]);assert.deepEqual(view.state.confirmationHeading.focusCalls,[{preventScroll:true}]);
 assert.equal(view.state.preview.amount,100000);const before={...view.state.form};await view.click('Edit');assert.deepEqual({...view.state.form},before);assert.equal(panel.scrollCalls.length,1);
}));
test('Invalid same-LEAF review never creates confirmation or scroll',async()=>withView({},async view=>{
 view.fill();view.state.form.destinationAllocationId=view.state.form.sourceAllocationId;await view.review();assert.equal(view.state.confirmationPanel,null);assert.equal(view.state.preview,null);assert.equal(view.calls.posts.length,0);
}));
test('Reduced-motion reallocation review uses auto scroll and cancelled review stays still',async()=>withView({},async view=>{
 view.fill();await view.review();const panel=view.state.confirmationPanel;panel.scrollCalls=[];panel.ownerDocument={defaultView:{matchMedia:()=>({matches:true})}};
 await view.state.scrollToConfirmation(view.state.preview);assert.deepEqual(panel.scrollCalls,[{behavior:'auto',block:'start'}]);panel.scrollCalls=[];const old=view.state.preview;view.state.preview=null;await view.state.scrollToConfirmation(old);assert.deepEqual(panel.scrollCalls,[]);
}));


test('Description remains optional text input with 500-character validation and Edit round-trip',async()=>withView({},async view=>{
 const field=find(view.root,n=>n.props.id==='reallocation-description');assert.equal(field.type,'input');assert.equal(field.props.type,'text');assert.equal(field.props.maxlength,'500');assert.equal(field.props.required,undefined);assert.equal(find(view.root,n=>n.type==='textarea'),null);
 view.fill();view.state.form.description='a'.repeat(500);await view.review();assert.equal(view.state.preview.description.length,500);await view.click('Edit');assert.equal(view.state.form.description.length,500);
 view.state.form.description='a'.repeat(501);await view.review();assert.equal(view.state.preview,null);assert.ok(view.state.fieldErrors.description);assert.equal(view.calls.posts.length,0);
}));
test('Unified DateTimePicker preserves WIB intent, balance estimates and six-field posting payload',async()=>withView({},async view=>{
 view.fill();find(view.root,n=>n.props['data-datetime']).props.onClick();await flush();assert.equal(view.state.form.transactionLocal,'2026-11-25T11:00');assert.equal(view.calls.posts.length,0);
 await view.review();assert.equal(view.state.preview.transactionAt,'2026-11-25T04:00:00.000Z');const estimate={...view.state.reviewEstimate};await view.click('Edit');assert.equal(view.state.form.transactionLocal,'2026-11-25T11:00');await view.review();assert.deepEqual({...view.state.reviewEstimate},estimate);
 await view.click('Confirm & Post Reallocation');const payload=view.calls.posts[0];assert.equal(payload.transactionAt,'2026-11-25T04:00:00.000Z');assert.equal(payload.amount,100000);assert.deepEqual(Object.keys(payload).sort(),['sourceAllocationId','destinationAllocationId','amount','transactionAt','description','idempotencyKey'].sort());
}));
