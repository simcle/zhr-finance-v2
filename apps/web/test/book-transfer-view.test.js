import { estimateBookTransferBalances } from '../src/services/physical-balances.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Vue from 'vue';
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc';
import { USER_ROLE } from '@zhr-finance/contracts';
import { ApiError } from '../src/services/api.js';
import { BookTransferValidationError } from '../src/services/book-transfer.js';
import { createBookTransferRecovery } from '../src/services/book-transfer-recovery.js';

import { buildBookTransferReview } from '../src/utils/book-transfer-review.js';

import { utcToWibLocal } from '../src/utils/cash-in-wib.js';
import { formatRupiahInput } from '../src/utils/rupiah-input.js';
import { formatRupiah } from '../src/utils/money.js';

// Compile the actual SFC script and template. A small Vue host renderer replaces
// the DOM, while only external I/O and shared selector/link components are stubbed.
const filename = new URL('../src/views/BookTransferView.vue', import.meta.url);
const { descriptor, errors } = parse(readFileSync(filename, 'utf8'));
assert.deepEqual(errors, []);
const script = compileScript(descriptor, { id: 'book-transfer-view-test' });
const template = compileTemplate({ source: descriptor.template.content, filename: filename.pathname,
    id: 'book-transfer-view-test', compilerOptions: { mode: 'function', bindingMetadata: script.bindings } });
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
const KEY = `zhr-finance:pending-book-transfer:v1:${USER}`;
const ATTEMPT_KEY = '123e4567-e89b-42d3-a456-426614174000';
const originalPayload = () => ({ sourceAccountId: '507f1f77bcf86cd799439011', destinationAccountId: '507f1f77bcf86cd799439014',
    amount: 100000, idempotencyKey: ATTEMPT_KEY });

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
    const selector = Vue.defineComponent({ props: ['modelValue', 'options', 'disabled', 'label', 'placeholder'], setup: props => () =>
        Vue.h('div', { 'data-selector': props.label, 'data-disabled': props.disabled },
            props.options.find(option => option.value === props.modelValue)?.label ?? props.placeholder) });
    const imports = {
        vue: Vue,
        'vue-router': { RouterLink: { props: ['to'], setup: (_props, { slots }) => () => Vue.h('a', {}, slots.default?.()) }, useRouter: () => router, useRoute: () => ({ fullPath: '/book-transfer' }) },
        'lucide-vue-next': { LoaderCircle: () => Vue.h('span') }, '@zhr-finance/contracts': { USER_ROLE },
        '../components/ui/AppSelect.vue': { default: selector },
        '../components/ui/AppRupiahInput.vue': { default: { props: ['modelValue', 'disabled'], emits: ['update:modelValue'], setup: (props, { emit }) => () => Vue.h('input', { value: formatRupiahInput(props.modelValue), disabled: props.disabled, onRawInput: value => emit('update:modelValue', value) }) } }, '../stores/auth.js': { useAuthStore: () => auth },
        '../services/api.js': { ApiError },
        '../services/book-transfer.js': { BookTransferValidationError, postBookTransfer: async payload => {
            calls.posts.push(structuredClone(payload));
            assert.ok(storageData.has(KEY), 'Pending payload must exist before dispatch');
            assert.equal(storageData.get(`${KEY}:guard`), 'dispatching');
            if (options.postHook) return options.postHook(payload);
            if (options.postError) throw options.postError;
            return { id: '507f1f77bcf86cd799439030' };
        } },
        '../services/physical-balances.js': { estimateBookTransferBalances, readPhysicalBalances: async (source, destination) => {
            calls.balances.push([source, destination]);
            if (options.balanceHook) return options.balanceHook(source, destination);
            if (options.balanceError) throw options.balanceError;
            return { items: [{ accountId: source, balance: options.sourceBalance ?? 200000 }, { accountId: destination, balance: options.destinationBalance ?? 23000 }], snapshotAt: '2026-11-20T01:00:00.000Z' };
        } },
        '../services/book-transfer-recovery.js': { createBookTransferRecovery },
        '../services/cash-out-accounts.js': { listActiveCashOutAccounts: async () => {
            calls.accounts++; if (options.catalogError) throw options.catalogError;
            return [originalPayload().sourceAccountId, originalPayload().destinationAccountId].map((id,index)=>({id,name:index?'Destination':'Source',code:index?'DST':'SRC',type:'BANK',status:'ACTIVE',version:999}));
        } },
        '../utils/cash-in-wib.js': { utcToWibLocal },
        '../utils/book-transfer-review.js': { buildBookTransferReview }, '../utils/money.js': { formatRupiah }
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
        fill() { Object.assign(state.form, { sourceAccountId: originalPayload().sourceAccountId, destinationAccountId: originalPayload().destinationAccountId,
            amount: '100000' }); },
        async review() { const form = find(root, node => node.type === 'form'); assert.ok(form); await form.props.onSubmit({ preventDefault() {} }); await flush(); },
        close() { renderer.render(null, root); }
    };
}

async function withView(options, run) { const view = await harness(options); try { await run(view); } finally { view.close(); } }

test('A/B restored pending renders original debit IDs, Rupiah, precise WIB time and description without selector loading', async () => {
    const pending = originalPayload();
    await withView({ pending }, async view => {
        assert.match(view.text(), /Physical Account Sumber ID/); assert.ok(view.text().includes(pending.sourceAccountId));
        assert.match(view.text(), /Physical Account Tujuan ID/); assert.ok(view.text().includes(pending.destinationAccountId));
        assert.ok(view.text().includes(formatRupiah(pending.amount)));
        assert.ok(!view.text().includes(pending.idempotencyKey)); assert.ok(!view.text().includes('Known account'));
        assert.deepEqual(view.state.pendingAttempt, pending); assert.deepEqual([...view.storageData], [...view.initial]);
        assert.equal(view.calls.accounts, 0); assert.equal(view.calls.allocations, 0); assert.equal(view.calls.posts.length, 0); assert.equal(view.calls.uuid, 0);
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
        assert.equal(find(view.root, node => node.props.id === 'book-transfer-amount').props.value, formatRupiahInput(before.amount));
        assert.equal(view.calls.uuid, 0); assert.equal(view.calls.posts.length, 0); assert.equal(view.storageData.size, 0);
    });
});
for (const role of ['ADMIN', 'FINANCE']) test(`F ${role} generates UUID only on new confirmation; review/edit do not dispatch`, async () => {
    await withView({ role }, async view => {
        assert.equal(view.state.form.sourceAccountId, ''); assert.equal(view.state.form.destinationAccountId, '');
        view.fill(); await view.review(); assert.equal(view.calls.uuid, 0); await view.click('Edit'); await view.review(); assert.equal(view.calls.uuid, 0);
        await view.click('Confirm & Post Book Transfer'); assert.equal(view.calls.uuid, 1); assert.equal(view.calls.posts.length, 1);
        assert.equal(view.calls.posts[0].idempotencyKey, ATTEMPT_KEY); assert.equal(view.calls.navigation[0].name, 'financial-transaction-detail');
        await view.state.confirmPosting(); assert.equal(view.calls.uuid, 1); assert.equal(view.calls.posts.length, 1);
    });
});
test('G actual 401 wiring invalidates auth and redirects login without losing original pending', async () => {
    await withView({ postError: new ApiError(401, 'UNAUTHORIZED', 'Expired') }, async view => {
        view.fill(); await view.review(); await view.click('Confirm & Post Book Transfer');
        assert.equal(view.calls.invalidations, 1); assert.equal(view.auth.isAuthenticated, false);
        assert.deepEqual(view.calls.navigation, [{ name: 'login', query: { redirect: '/book-transfer' } }]);
        assert.deepEqual(JSON.parse(view.storageData.get(KEY)).payload, view.calls.posts[0]);
        await view.state.retryPending(); assert.equal(view.calls.posts.length, 1);
    });
});
for (const navigation of ['throw', 'failure']) test(`H 401 login navigation ${navigation} keeps session invalidated and disallows repost`, async () => {
    await withView({ postError: new ApiError(401, 'UNAUTHORIZED', 'Expired'), navigation }, async view => {
        view.fill(); await view.review(); await view.click('Confirm & Post Book Transfer');
        assert.equal(view.calls.invalidations, 1); assert.equal(view.auth.isAuthenticated, false); assert.equal(view.state.canPost, false);
        assert.match(view.text(), /Sesi berakhir/); assert.equal(find(view.root, node => node.type === 'form'), null);
        await view.state.confirmPosting(); await view.state.retryPending(); assert.equal(view.calls.posts.length, 1); assert.equal(view.calls.uuid, 1);
        assert.deepEqual(JSON.parse(view.storageData.get(KEY)).payload, view.calls.posts[0]);
    });
});
test('I initial pending setItem failure blocks before HTTP dispatch', async () => {
    await withView({ initialStorageFailure: true }, async view => {
        view.fill(); await view.review(); await view.click('Confirm & Post Book Transfer');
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

test('Read failure still allows explicit review with unavailable balances and no fabricated estimates', async () => {
    await withView({balanceError:new TypeError('network')}, async view => {
        view.fill(); await view.review();
        assert.match(view.text(), /Source/); assert.match(view.text(), /DST — Destination/);
        assert.match(view.text(), /sebelum\/sesudah.*tidak tersedia/);
        assert.match(view.text(), /Total dana fisik tetap/);
        assert.equal(view.calls.posts.length, 0); assert.equal(view.calls.uuid, 0);
    });
});
test('Same source and destination fails field validation before UUID or posting', async () => {
    await withView({}, async view => {
        view.fill(); view.state.form.destinationAccountId = view.state.form.sourceAccountId;
        await view.review(); assert.equal(view.state.preview, null);
        assert.match(view.state.fieldErrors.destinationAccountId, /berbeda/);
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
        view.fill(); await view.review(); await view.click('Confirm & Post Book Transfer');
        assert.equal(view.state.catalogRequiresRefresh, true); assert.equal(view.calls.posts.length, 1);
        await view.review(); assert.equal(view.state.preview, null);
        await view.click('Refresh Accounts'); assert.equal(view.state.catalogRequiresRefresh, false);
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
        view.fill(); await view.review(); await view.click('Confirm & Post Book Transfer');
        assert.match(view.text(), /Book Transfer berhasil diposting/);
        assert.match(view.text(), /507f1f77bcf86cd799439030/);
        assert.equal(find(view.root, node => node.type === 'form'), null);
        assert.equal(view.state.formLocked, true);
        view.state.preview = originalPayload(); await view.state.confirmPosting();
        assert.equal(view.calls.posts.length, 1);
    });
});
test('Vue form exposes only the three inputs and never presents metadata version as a balance',async()=>{
 await withView({},async view=>{
  const fields=[];const walk=node=>{if(['input','textarea'].includes(node.type))fields.push(node);node.children.forEach(walk);};walk(view.root);
  assert.deepEqual(fields.map(x=>x.props.id),['book-transfer-amount']);
  assert.match(view.text(),/Waktu transaksi ditetapkan server/);assert.match(view.text(),/Tidak tersedia/);assert.ok(!view.text().includes('999'));
  assert.equal(view.state.form.sourceAccountId,'');assert.equal(view.state.form.destinationAccountId,'');
  view.fill();await view.review();assert.equal(view.calls.posts.length,0);assert.equal(view.calls.uuid,0);
 });
});
test('Concurrent confirmations and retries while HTTP pending dispatch one exact intent',async()=>{
 let complete;await withView({postHook:()=>new Promise(resolve=>{complete=resolve;})},async view=>{
  view.fill();await view.review();const sending=view.state.confirmPosting();await flush();
  await view.state.confirmPosting();await view.state.retryPending();assert.equal(view.calls.posts.length,1);assert.equal(view.calls.uuid,1);assert.equal(view.state.submitting,true);
  assert.deepEqual(Object.keys(view.calls.posts[0]).sort(),['sourceAccountId','destinationAccountId','amount','idempotencyKey'].sort());
  complete({id:'507f1f77bcf86cd799439030'});await sending;assert.equal(view.calls.navigation[0].name,'financial-transaction-detail');
 });
});
for(const [status,code,pattern,pending]of [[409,'INSUFFICIENT_BALANCE',/tidak mencukupi/,false],[409,'IDEMPOTENCY_CONFLICT',/Identitas request berbenturan/,true],[503,'POSTING_OUTCOME_UNKNOWN',/belum dapat dipastikan/,true],[500,'INTERNAL_ERROR',/belum dapat dipastikan/,true]])test(`Vue ${status}/${code} preserves correct recovery UX`,async()=>{
 await withView({postError:new ApiError(status,code,'Error')},async view=>{
  view.fill();await view.review();await view.click('Confirm & Post Book Transfer');
  assert.match(view.text(),pattern);assert.equal(!!view.state.pendingAttempt,pending);assert.equal(view.calls.posts.length,1);
  if(pending){assert.equal(find(view.root,node=>node.type==='form'),null);assert.deepEqual(JSON.parse(view.storageData.get(KEY)).payload,view.calls.posts[0]);}
 });
});

test('Authoritative pair is refreshed before review and estimates remain outside exact posting payload',async()=>{
    await withView({},async view=>{
        view.fill(); await flush(); const reads=view.calls.balances.length;
        await view.review(); assert.equal(view.calls.balances.length,reads+1);
        assert.deepEqual(view.state.reviewEstimate,{sourceBefore:200000,sourceAfter:100000,destinationBefore:23000,destinationAfter:123000});
        assert.match(view.text(),/Snapshot|snapshot/);assert.match(view.text(),/bukan reservasi/);
        await view.click('Confirm & Post Book Transfer');
        assert.deepEqual(Object.keys(view.calls.posts[0]).sort(),['sourceAccountId','destinationAccountId','amount','idempotencyKey'].sort());
    });
});
test('Insufficient snapshot source balance prevents new review and displays guidance',async()=>{
    await withView({sourceBalance:5000},async view=>{
        view.fill();await view.review();assert.equal(view.state.preview,null);
        assert.match(view.text(),/tidak mencukupi/);assert.equal(view.calls.posts.length,0);assert.equal(view.calls.uuid,0);
    });
});
test('Ineligible balance target requires catalog refresh, not submission',async()=>{
    await withView({balanceError:new ApiError(409,'ACCOUNT_NOT_ELIGIBLE','Changed')},async view=>{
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
    let complete;await withView({balanceHook:(source,destination)=>new Promise(resolve=>{complete=()=>resolve({items:[{accountId:source,balance:999},{accountId:destination,balance:11}],snapshotAt:'2026-11-20T01:00:00.000Z'});})},async view=>{
        view.fill();assert.equal(view.calls.balances.length,1);const old=complete;
        view.state.form.destinationAccountId='';old();await flush();assert.equal(view.state.balanceSnapshot,null);assert.equal(view.state.destinationBalance,undefined);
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
    const complete=[];await withView({balanceHook:(source,destination)=>new Promise(resolve=>{complete.push(()=>resolve({items:[{accountId:source,balance:200000},{accountId:destination,balance:23000}],snapshotAt:'2026-11-20T01:00:00.000Z'}));})},async view=>{
        view.fill();const reviewing=view.state.reviewPosting();assert.equal(view.state.formLocked,true);const count=view.calls.balances.length;
        await view.state.reviewPosting();assert.equal(view.calls.balances.length,count);assert.equal(view.calls.uuid,0);assert.equal(view.calls.posts.length,0);
        complete.forEach(fn=>fn());await reviewing;assert.ok(view.state.preview);
    });
});

test('Unavailable balance read preserves explicit confirmed posting behavior',async()=>{
 await withView({balanceError:new TypeError('network')},async view=>{
  view.fill();await view.review();assert.ok(view.state.preview);assert.equal(view.state.reviewEstimate,null);
  assert.match(view.text(),/tidak tersedia/);await view.click('Confirm & Post Book Transfer');
  assert.equal(view.calls.posts.length,1);assert.deepEqual(Object.keys(view.calls.posts[0]).sort(),['sourceAccountId','destinationAccountId','amount','idempotencyKey'].sort());
 });
});
test('Authoritative zero is displayed as zero rather than an unavailable read',async()=>{
 await withView({sourceBalance:0,destinationBalance:0},async view=>{
  view.fill();await flush();assert.equal(view.state.sourceBalance,0);assert.equal(view.state.destinationBalance,0);
  assert.ok(view.text().includes(formatRupiah(0)));await view.review();assert.equal(view.state.preview,null);assert.match(view.state.fieldErrors.amount,/tidak mencukupi/);
 });
});
test('Late balance result after unmount cannot publish a snapshot',async()=>{
 let resolve;await withView({balanceHook:()=>new Promise(done=>{resolve=done;})},async view=>{
  view.fill();view.close();resolve({items:[{accountId:originalPayload().sourceAccountId,balance:115000},{accountId:originalPayload().destinationAccountId,balance:55000}],snapshotAt:'2026-11-21T08:00:00.000Z'});await flush();
  assert.equal(view.state.balanceSnapshot,null);assert.equal(view.calls.posts.length,0);
 });
});
test('Current-session 401 still invalidates authentication when the selected pair changes',async()=>{
 let reject;await withView({balanceHook:()=>new Promise((_done,fail)=>{reject=fail;})},async view=>{
  view.fill();view.state.form.destinationAccountId='';reject(new ApiError(401,'UNAUTHORIZED','Expired'));await flush();
  assert.equal(view.calls.invalidations,1);assert.equal(view.auth.isAuthenticated,false);assert.equal(view.calls.posts.length,0);
 });
});
test('Destination account label is shown once in the form and retained in confirmation',async()=>{
 await withView({},async view=>{
  view.fill();await flush();assert.equal((view.text().match(/DST — Destination/g)||[]).length,1);
  assert.equal(view.state.form.destinationAccountId,originalPayload().destinationAccountId);
  await view.review();assert.equal((view.text().match(/DST — Destination/g)||[]).length,2);
  assert.equal(view.state.preview.destinationAccountId,originalPayload().destinationAccountId);assert.equal(view.calls.posts.length,0);
 });
});


test('Enterprise form keeps placeholders separate and Rupiah display preserves four-field intent', async () => {
    await withView({}, async view => {
        assert.match(view.text(), /Select Physical Account/);
        assert.ok(view.state.accountOptions.every(option => option.value !== ''));
        const amount = find(view.root, node => node.props.id === 'book-transfer-amount');
        amount.props.onRawInput('5000');
        Object.assign(view.state.form, { sourceAccountId: originalPayload().sourceAccountId, destinationAccountId: originalPayload().destinationAccountId });
        await flush();
        assert.equal(amount.props.value, '5.000');
        await view.review();
        assert.deepEqual({ ...view.state.reviewEstimate }, { sourceBefore: 200000, sourceAfter: 195000, destinationBefore: 23000, destinationAfter: 28000 });
        assert.match(view.text(), /SRC — Source/); assert.match(view.text(), /DST — Destination/);
        assert.match(view.text(), /bukan reservasi/);
        await view.click('Edit'); assert.equal(view.state.form.amount, '5000'); assert.equal(amount.props.value, '5.000');
        await view.review(); await view.click('Confirm & Post Book Transfer');
        assert.deepEqual(view.calls.posts, [{ ...originalPayload(), amount: 5000 }]);
    });
});

test('Successful review scrolls once after render and Edit or account refresh never scrolls confirmation', async () => {
    await withView({}, async view => {
        assert.equal(view.state.confirmationPanel, null);
        view.fill(); await flush(); assert.equal(view.state.confirmationPanel, null);
        await view.review();
        const panel = view.state.confirmationPanel;
        assert.deepEqual(panel.scrollCalls, [{ behavior: 'smooth', block: 'start' }]);
        assert.deepEqual(view.state.confirmationHeading.focusCalls, [{ preventScroll: true }]);
        await view.state.reviewPosting(); assert.equal(panel.scrollCalls.length, 1);
        const before = { ...view.state.form }; await view.click('Edit');
        await view.state.loadAccounts(); await flush();
        assert.deepEqual({ ...view.state.form }, before); assert.equal(panel.scrollCalls.length, 1);
        assert.equal(view.calls.posts.length, 0);
    });
});

test('Invalid same-account review does not render or scroll confirmation', async () => {
    await withView({}, async view => {
        view.fill(); view.state.form.destinationAccountId = view.state.form.sourceAccountId;
        await view.review(); assert.equal(view.state.preview, null); assert.equal(view.state.confirmationPanel, null);
        assert.ok(view.state.fieldErrors.destinationAccountId); assert.equal(view.calls.posts.length, 0);
    });
});

test('Reduced motion uses auto scrolling and stale review cannot scroll', async () => {
    await withView({}, async view => {
        view.fill(); await view.review();
        const panel = view.state.confirmationPanel; panel.scrollCalls = [];
        panel.ownerDocument = { defaultView: { matchMedia: () => ({ matches: true }) } };
        await view.state.scrollToConfirmation(view.state.preview);
        assert.deepEqual(panel.scrollCalls, [{ behavior: 'auto', block: 'start' }]);
        const previous = view.state.preview; await view.click('Edit'); panel.scrollCalls = [];
        await view.state.scrollToConfirmation(previous); assert.deepEqual(panel.scrollCalls, []);
    });
});
