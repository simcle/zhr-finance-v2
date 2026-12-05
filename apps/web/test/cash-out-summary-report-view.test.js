import * as reportExport from '../src/services/report-export.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { parse, compileScript, compileTemplate, compileStyle } from '@vue/compiler-sfc';
import * as report from '../src/services/cash-out-summary-report.js';
import { allocationDisplayRows } from '../src/services/allocation-balance-report.js';
import { ApiError } from '../src/services/api.js';
import { formatRupiah } from '../src/utils/money.js';
import { formatWibDateTime } from '../src/utils/transaction-history.js';
import { cashOutSummaryFixture, cashOutDetailFixture, cashOutCatalog, cashOutAccounts, manyCashOutRecords, cashOutId as id } from '../test-support/cash-out-summary-fixture.js';

const dom = new JSDOM('<!doctype html><html><body></body></html>');
for (const key of ['window', 'document', 'Document', 'ShadowRoot', 'HTMLElement', 'Element', 'SVGElement', 'Node', 'Event', 'HTMLIFrameElement', 'HTMLButtonElement', 'HTMLInputElement', 'HTMLSelectElement', 'HTMLTextAreaElement', 'MutationObserver', 'MouseEvent', 'KeyboardEvent', 'FocusEvent']) globalThis[key] = dom.window[key];
globalThis.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
globalThis.requestAnimationFrame = callback => setTimeout(callback, 0);
globalThis.cancelAnimationFrame = clearTimeout;
HTMLElement.prototype.scrollIntoView = function () {};
after(() => dom.window.close());
const Vue = await import('vue'), Headless = await import('@headlessui/vue');
const file = new URL('../src/views/CashOutSummaryReportView.vue', import.meta.url);
const { descriptor, errors } = parse(readFileSync(file, 'utf8')); assert.deepEqual(errors, []);
const script = compileScript(descriptor, { id: 'cash-out-summary-view' });
const code = script.content.replace(/^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/gm, (_m, b, s) => b.trim().startsWith('{') ? `const ${b}=imports[${JSON.stringify(s)}];` : `const ${b}=imports[${JSON.stringify(s)}].default;`).replace('export default', 'return');
const template = compileTemplate({ source: descriptor.template.content, filename: file.pathname, id: 'cash-out-summary-view', compilerOptions: { mode: 'function', bindingMetadata: script.bindings } });
assert.deepEqual(template.errors, []);
const flush = async () => { await Vue.nextTick(); await new Promise(resolve => setTimeout(resolve, 30)); await Vue.nextTick(); };
async function view(options, run) {
    const calls = { summary: [], detail: [], detailSignals: [], accounts: [], hierarchy: 0, routes: [], exports: [], downloads: [] }, signals = [];
    const auth = Vue.reactive({ isAuthenticated: options.role !== 'anonymous', sessionEpoch: 1, user: { id: 'fixture-user', role: options.role ?? 'ADMIN' }, invalidateSession() { this.isAuthenticated = false; this.sessionEpoch++; } });
    const component = new Function('imports', code)({
        '@headlessui/vue': Headless,
        'lucide-vue-next': { Download: { render: () => Vue.h('svg') }, X: { render: () => Vue.h('svg') } },
        '../services/report-export.js': { ...reportExport, createReportExportWorkspace: args => reportExport.createReportExportWorkspace({ ...args,
            request: async (name, filters, transfer) => { calls.exports.push({ name, filters, signal: transfer.signal }); return options.exportRequest ? options.exportRequest(name, filters, transfer) : { blob: new Blob(['fixture']), filename: 'cash-out.csv' }; },
            save: async file => { calls.downloads.push(file); if (options.exportSave) await options.exportSave(file); }
        }) },
        vue: Vue, 'vue-router': { useRouter: () => ({ replace: async r => calls.routes.push(r) }), RouterLink: { props: ['to'], setup: (p, { attrs, slots }) => () => Vue.h('a', { ...attrs, href: '/transactions/' + p.to.params.id }, slots.default()) } },
        '../stores/auth.js': { useAuthStore: () => auth },
        '../components/ui/AppSelect.vue': { default: { props: ['modelValue', 'label', 'options', 'disabled'], emits: ['update:modelValue'], setup: (p, { emit }) => () => Vue.h('label', { class: 'select-stub' }, [p.label, Vue.h('select', { 'aria-label': p.label, value: p.modelValue, disabled: p.disabled, onChange: e => emit('update:modelValue', e.target.value) }, p.options.map(o => Vue.h('option', { value: o.value }, o.label)))]) } },
        '../components/ui/AppMonthPicker.vue': { default: { props: ['modelValue', 'label', 'disabled'], emits: ['update:modelValue'], setup: (p, { emit }) => () => Vue.h('button', { 'data-month': true, disabled: p.disabled, 'aria-label': p.label, onClick: () => emit('update:modelValue', '2026-12') }, p.modelValue) } },
        '../services/cash-out-summary-report.js': { ...report, initialCashOutSummaryState: () => report.initialCashOutSummaryState('2026-11'),
            createCashOutSummaryWorkspace: args => report.createCashOutSummaryWorkspace({ ...args,
                readSummary: async (q, t) => { calls.summary.push({ ...q }); signals.push(t.signal); const r = options.summary ? await options.summary(q, t) : cashOutSummaryFixture(q, { empty: options.empty }); return report.parseCashOutSummary(r, q); },
                readDetail: async (q, t) => { calls.detail.push({ ...q }); calls.detailSignals.push(t.signal); signals.push(t.signal); const r = options.detail ? await options.detail(q, t) : cashOutDetailFixture(q, { empty: options.empty }); return report.parseCashOutTransactions(r, q); },
                hierarchy: async () => { calls.hierarchy++; return options.hierarchy ? options.hierarchy() : cashOutCatalog(); },
                listAccounts: async q => { calls.accounts.push(q); return options.accounts ? options.accounts(q) : { items: cashOutAccounts(), hasNext: false }; }
            }) },
        '../services/allocation-balance-report.js': { allocationDisplayRows }, '../utils/money.js': { formatRupiah }, '../utils/transaction-history.js': { formatWibDateTime }
    });
    component.render = new Function('Vue', template.code)(Vue);
    const root = document.createElement('div'); document.body.append(root); const app = Vue.createApp(component); app.mount(root); await flush();
    let mounted = true;
    const unmount = () => { if (mounted) { mounted = false; app.unmount(); root.remove(); } };
    try { await run({ root: document.body, host: root, calls, auth, signals, flush, unmount }); } finally { unmount(); }
}
const button = (v, text) => [...v.root.querySelectorAll('button')].find(b => b.textContent === text);
async function click(v, text) { const b = button(v, text); assert.ok(b, 'Missing button ' + text); b.click(); await v.flush(); }
async function choose(v, label, value) { const s = v.root.querySelector(`select[aria-label="${label}"]`); assert.ok(s); s.value = value; s.dispatchEvent(new Event('change', { bubbles: true })); await v.flush(); }

for (const role of ['ADMIN', 'FINANCE']) test('Mounted dashboard ' + role + ' uses authoritative KPIs, WIB month and current hierarchy', () => view({ role }, async v => {
    assert.equal(v.calls.summary.length, 1); assert.deepEqual(v.calls.summary[0], { month: '2026-11' }); assert.equal(v.calls.detail.length, 0);
    assert.deepEqual([...v.root.querySelectorAll('.report-kpis strong')].map(n => n.textContent), ['Rp1.000', '4', '4']);
    assert.match(v.root.textContent, /hierarchy dan nama Allocation terkini/); assert.match(v.root.textContent, /bukan pengeluaran tambahan/);
    assert.match(v.root.querySelector('.summary-snapshot').textContent, /WIB/); assert.doesNotMatch(v.root.textContent, /WIB WIB|Export CSV/);
    assert.equal(v.root.querySelectorAll('.hierarchy-table tbody tr').length, 7);
}));
for (const role of ['VIEWER', 'anonymous']) test(role + ' has no controls, report data or catalog requests', () => view({ role }, async v => {
    assert.equal(v.root.querySelector('select'), null); assert.equal(v.root.querySelector('table'), null);
    assert.equal(v.calls.summary.length, 0); assert.equal(v.calls.accounts.length, 0); assert.equal(v.calls.hierarchy, 0);
}));
test('Donut and legend use only non-overlapping chart IDs, exact amounts and backend shares', () => view({}, async v => {
    const categories = [...v.root.querySelectorAll('.distribution-legend li')];
    assert.deepEqual(categories.map(n => n.dataset.allocationId), [id(1), id(6)]);
    assert.match(categories[0].textContent, /Belanja.*Rp600.*60,00%/); assert.match(categories[1].textContent, /Promosi.*Rp400.*40,00%/);
    const svg = v.root.querySelector('svg[role="img"]'); assert.ok(svg); assert.ok(svg.querySelector('desc'));
    assert.equal(svg.querySelectorAll('g circle').length, 2); assert.equal(v.root.querySelectorAll('.hierarchy-table tr[data-kind="GROUP"]').length, 3);
    assert.equal(v.root.querySelector('.report-kpis strong').textContent, 'Rp1.000');
}));
test('Duplicate Allocation names retain parent context and distinct real ID selections', () => view({ summary: async q => {
    const r = cashOutSummaryFixture(q); for (const n of r.nodes) if ([id(3), id(4)].includes(n.allocationId)) n.name = 'Bahan'; return r;
} }, async v => {
    const options = [...v.root.querySelector('select[aria-label="Allocation GROUP / LEAF"]').options];
    for (const n of [3, 4]) {
        const option = options.find(o => o.value === id(n)); assert.ok(option); assert.match(option.textContent, /Material › Bahan/); assert.ok(option.textContent.includes(id(n).slice(-8)));
    }
}));
test('Nested GROUP collapse is presentation-only and preserves amounts/chart without API reads', () => view({}, async v => {
    const toggle = v.root.querySelector('button[aria-label="Collapse Belanja"]'); toggle.click(); await v.flush();
    assert.equal(toggle.getAttribute('aria-expanded'), 'false'); assert.equal(v.root.querySelectorAll('.hierarchy-table tbody tr').length, 3);
    assert.equal(v.calls.summary.length, 1); assert.equal(v.calls.detail.length, 0); assert.equal(v.root.querySelectorAll('.distribution-legend li').length, 2);
    v.root.querySelector('button[aria-label="Expand Belanja"]').click(); await v.flush(); assert.equal(v.root.querySelectorAll('.hierarchy-table tbody tr').length, 7);
}));
test('GROUP action loads descendant transactions, preserving Summary totals and existing Detail route', () => view({}, async v => {
    v.root.querySelector('button[aria-label="Lihat transaksi Material"]').click(); await v.flush();
    assert.deepEqual(v.calls.detail[0], { month: '2026-11', rootAllocationId: id(2), limit: 50 }); assert.equal(v.calls.summary.length, 1);
    assert.equal(v.root.querySelectorAll('.transaction-table tbody tr').length, 3);
    assert.match(v.root.querySelector('.detail-totals').textContent, /Rp600.*3 transaksi/); assert.equal(v.root.querySelector('.report-kpis strong').textContent, 'Rp1.000');
    const first = v.root.querySelector('.transaction-table tbody tr'); assert.equal(first.querySelector('a').getAttribute('href'), '/transactions/' + id(103));
    assert.ok(first.textContent.includes(id(21))); assert.ok(first.textContent.includes(id(4))); assert.match(first.textContent, /Synthetic account 21.*Bahan B/);
    assert.match(v.root.textContent, /snapshot terpisah/); assert.match(v.root.textContent, /Deskripsi tersedia di Transaction Detail/);
}));
test('Allocation and account filters support all statuses and combine with MonthPicker', () => view({}, async v => {
    const options = [...v.root.querySelector('select[aria-label="Allocation GROUP / LEAF"]').options];
    for (const value of ['GROUP', 'LEAF', 'ACTIVE', 'INACTIVE', 'ARCHIVED']) assert.ok(options.some(n => n.textContent.includes(value)));
    assert.match(v.root.querySelector('select[aria-label="Payment Account"]').textContent, /INACTIVE/);
    await choose(v, 'Allocation GROUP / LEAF', id(2)); assert.equal(v.calls.summary.at(-1).rootAllocationId, id(2)); assert.equal(v.calls.detail.length, 0);
    await click(v, 'Lihat transaksi scope ini'); assert.equal(v.calls.detail.at(-1).rootAllocationId, id(2));
    await choose(v, 'Payment Account', id(21)); assert.equal(v.root.querySelector('[role="dialog"]'), null);
    await click(v, 'Lihat transaksi scope ini'); assert.equal(v.calls.detail.at(-1).accountId, id(21));
    v.root.querySelector('[data-month]').click(); await v.flush(); assert.deepEqual(v.calls.summary.at(-1), { month: '2026-12', rootAllocationId: id(2), accountId: id(21) });
    assert.equal(v.root.querySelector('[role="dialog"]'), null); assert.equal(v.root.querySelector('.transaction-table'), null);
    await click(v, 'Lihat transaksi scope ini'); assert.equal(v.calls.detail.at(-1).month, '2026-12'); assert.equal(v.calls.detail.at(-1).cursor, undefined);
    assert.equal(v.root.querySelectorAll('.transaction-table tbody tr').length, 1);
}));
test('Next/Previous use cursors; filter and Refresh reset page with exactly one request per source', () => view({ detail: async q => cashOutDetailFixture(q, { records: manyCashOutRecords() }) }, async v => {
    await click(v, 'Lihat transaksi scope ini'); assert.equal(v.root.querySelectorAll('.transaction-table tbody tr').length, 50);
    await click(v, 'Next'); assert.equal(v.root.querySelectorAll('.transaction-table tbody tr').length, 1); assert.match(v.root.querySelector('.report-pagination').textContent, /Halaman 2.*Akhir daftar/);
    assert.equal(button(v, 'Next').disabled, true); await click(v, 'Previous'); assert.equal(v.calls.detail.at(-1).cursor, undefined);
    await click(v, 'Next'); const counts = [v.calls.summary.length, v.calls.detail.length, v.calls.accounts.length, v.calls.hierarchy];
    await click(v, 'Tutup'); await click(v, 'Refresh'); assert.deepEqual([v.calls.summary.length, v.calls.detail.length, v.calls.accounts.length, v.calls.hierarchy], [counts[0]+1,counts[1],counts[2]+1,counts[3]+1]);
    await click(v, 'Lihat transaksi scope ini');
    assert.equal(v.calls.detail.at(-1).cursor, undefined); assert.doesNotMatch(v.root.querySelector('.report-pagination').textContent, /Halaman \d+ dari/);
    assert.equal(button(v, 'Previous').disabled, true);
}));
test('Summary/detail snapshot changes retain both authoritative values and show a concise notice', () => view({ detail: async q => cashOutDetailFixture(q, { records: manyCashOutRecords(2) }) }, async v => {
    await click(v, 'Lihat transaksi scope ini'); assert.equal(v.root.querySelector('.report-kpis strong').textContent, 'Rp1.000');
    assert.match(v.root.querySelector('.detail-totals').textContent, /Rp2/); assert.match(v.root.textContent, /Summary dan transaksi melihat data berbeda/);
}));
test('Zero report has real Rp0, empty donut state and a valid empty transaction page', () => view({ empty: true }, async v => {
    assert.deepEqual([...v.root.querySelectorAll('.report-kpis strong')].map(n => n.textContent), ['Rp0', '0', '0']);
    assert.equal(v.root.querySelector('svg[role="img"]'), null); assert.match(v.root.textContent, /Tidak ada debit Cash Out/);
    await click(v, 'Lihat transaksi scope ini'); assert.match(v.root.textContent, /Tidak ada transaksi Cash Out/); assert.equal(v.root.querySelector('.transaction-table'), null);
    assert.equal(button(v, 'Next').disabled, true);
}));
test('Unavailable optional labels fall back to complete copyable IDs without invented names', () => view({ accounts: async () => ({ items: [], hasNext: false }), hierarchy: async () => ({ rows: [] }), detail: async q => {
    const r = cashOutDetailFixture(q); r.rows[0].allocationId = id(999); r.hierarchyRevision = 9; return r;
} }, async v => {
    await click(v, 'Lihat transaksi scope ini'); const row = v.root.querySelector('.transaction-table tbody tr');
    assert.ok(row.textContent.includes(id(22))); assert.ok(row.textContent.includes(id(999))); assert.equal(row.querySelector('.entity-label'), null);
    assert.equal(row.querySelectorAll('code').length, 2); assert.doesNotMatch(row.textContent, /Unknown Allocation|Other|Synthetic account/);
}));
test('Later catalog pages and Refresh preserve inactive selected account absent from new first page', () => view({ accounts: async q => ({ items: [cashOutAccounts()[q.page === 0 ? 0 : 1]], hasNext: q.page === 0 }) }, async v => {
    await click(v, 'Muat akun berikutnya'); await choose(v, 'Payment Account', id(21));
    await click(v, 'Refresh'); assert.equal(v.root.querySelector('select[aria-label="Payment Account"]').value, id(21));
    assert.match(v.root.querySelector('select[aria-label="Payment Account"]').textContent, /Synthetic account 21.*INACTIVE/);
}));
test('Contextual catalog Retry recovers while retaining current report', () => {
    let fail = true;
    return view({ accounts: async () => { if (fail) throw Error('PRIVATE'); return { items: cashOutAccounts(), hasNext: false }; } }, async v => {
        assert.ok(button(v, 'Coba lagi daftar akun')); assert.ok(v.root.querySelector('.report-kpis')); assert.doesNotMatch(v.root.textContent, /PRIVATE/);
        fail = false; await click(v, 'Coba lagi daftar akun'); assert.equal(v.calls.summary.length, 1); assert.equal(button(v, 'Coba lagi daftar akun'), undefined);
    });
});
test('Loading/filter transition hides stale KPIs and aborted older responses cannot replace latest month', async () => {
    let resolveOld; const pending = new Promise(r => { resolveOld = r; });
    await view({ summary: q => q.month === '2026-11' ? pending : Promise.resolve(cashOutSummaryFixture(q)) }, async v => {
        assert.match(v.root.textContent, /Memuat Cash Out Summary/); assert.equal(v.root.querySelector('.report-kpis strong'), null);
        v.root.querySelector('[data-month]').click(); await v.flush(); assert.equal(v.signals[0].aborted, true);
        resolveOld(cashOutSummaryFixture()); await v.flush(); assert.match(v.root.querySelector('.summary-snapshot').textContent, /2026-12/);
    });
});
for (const status of [400, 401, 403, 404, 500, 503]) test('Mounted sanitized API state ' + status, () => view({ summary: async () => { throw new ApiError(status, status === 500 ? 'CASH_OUT_SUMMARY_DATA_INVALID' : 'REQUEST_ERROR', 'PRIVATE DB'); } }, async v => {
    assert.equal(v.root.querySelector('.report-kpis strong'), null); assert.doesNotMatch(v.root.textContent, /PRIVATE|Rp0/);
    if (status === 401) assert.equal(v.calls.routes[0].name, 'login'); else assert.ok(v.root.querySelector('[role="alert"]'));
}));
test('Detail error has independent Retry, leaving verified Summary visible', () => {
    let fail = true;
    return view({ detail: async q => { if (fail) throw Error('PRIVATE'); return cashOutDetailFixture(q); } }, async v => {
        await click(v, 'Lihat transaksi scope ini'); assert.ok(v.root.querySelector('.report-kpis strong')); assert.equal(v.root.querySelector('.transaction-table'), null);
        fail = false; await click(v, 'Coba lagi transaksi'); assert.ok(v.root.querySelector('.transaction-table')); assert.equal(v.calls.summary.length, 1);
    });
});
test('Role/session change immediately removes data and unmount aborts pending requests', async () => {
    await view({}, async v => { v.auth.user.role = 'VIEWER'; await v.flush(); assert.equal(v.root.querySelector('table'), null); assert.equal(v.root.querySelector('select'), null); });
    let resolve; await view({ summary: () => new Promise(r => { resolve = r; }) }, async v => {
        const signal = v.signals[0]; v.unmount(); assert.equal(signal.aborted, true); resolve(cashOutSummaryFixture()); await v.flush(); assert.equal(v.calls.summary.length, 1);
    });
});
test('Long identity stays one line with complete accessible value; labels are escaped as text', () => view({ detail: async q => {
    const r = cashOutDetailFixture(q); r.rows[0].transactionNo = '<script>unsafe</script>' + 'LONG'.repeat(30); return r;
} }, async v => {
    await click(v, 'Lihat transaksi scope ini'); const text = v.root.querySelector('.transaction-number>span');
    assert.equal(text.getAttribute('title'), text.textContent); assert.equal(text.getAttribute('aria-label'), text.textContent);
    assert.equal(v.root.querySelector('script'), null); assert.ok(v.root.querySelector('.transaction-table a').getAttribute('href').includes('/transactions/'));
}));
test('Responsive enterprise CSS compiles, scopes focus styling and keeps only necessary tables scrollable', () => {
    for (const style of descriptor.styles) { assert.equal(style.scoped, true); assert.deepEqual(compileStyle({ source: style.content, filename: file.pathname, id: 'data-v-cash-out-summary-view', scoped: true }).errors, []); }
    const css = descriptor.styles[0].content;
    for (const rule of [/max-width:1100px/, /border-radius:8px/, /min-height:40px/, /border-radius:5px/, /@media\(max-width:767px\)/, /grid-template-columns:1fr/, /overflow-x:auto/, /:focus-visible/, /box-shadow:none/]) assert.match(css, rule);
    assert.doesNotMatch(descriptor.template.content, /v-html/); assert.match(descriptor.template.content, /Download CSV/);
});

for (const role of ['ADMIN','FINANCE']) test('Download CSV '+role+' forwards Summary filters only, not drill-down/collapse/page',()=>view({role},async v=>{
    await choose(v,'Allocation GROUP / LEAF',id(2));await choose(v,'Payment Account',id(21));
    await click(v,'Lihat transaksi scope ini');await click(v,'Tutup');v.root.querySelector('button[aria-label="Collapse Material"]').click();await v.flush();
    await click(v,'Download CSV');assert.equal(v.calls.exports.length,1);assert.deepEqual(v.calls.exports[0].filters,{month:'2026-11',rootAllocationId:id(2),accountId:id(21)});
    assert.equal(v.calls.exports[0].name,'cash-out-summary');assert.equal(v.calls.downloads.length,1);assert.ok(!button(v,'Download CSV').disabled);
}));
test('Valid zero report stays exportable',()=>view({empty:true},async v=>{await click(v,'Download CSV');assert.equal(v.calls.exports.length,1);assert.equal(v.calls.downloads.length,1);}));
test('Preparing export prevents duplicate click independently of report data',async()=>{
    let finish;await view({exportRequest:()=>new Promise(r=>finish=r)},async v=>{
        await click(v,'Download CSV');const b=button(v,'Menyiapkan CSV...');assert.equal(b.disabled,true);assert.equal(b.getAttribute('aria-busy'),'true');b.click();await v.flush();assert.equal(v.calls.exports.length,1);assert.equal(v.root.querySelector('.report-kpis strong').textContent,'Rp1.000');
        finish({blob:new Blob(['bytes']),filename:'cash-out.csv'});await v.flush();assert.equal(v.calls.downloads.length,1);
    });
});
for(const reason of ['month','allocation','account','refresh','session','role','unmount'])test('Pending export cancelled on '+reason+'; stale file never downloaded',async()=>{
    let finish;await view({exportRequest:()=>new Promise(r=>finish=r)},async v=>{
        await click(v,'Download CSV');const signal=v.calls.exports[0].signal;
        if(reason==='month'){v.root.querySelector('[data-month]').click();await v.flush();}
        if(reason==='allocation')await choose(v,'Allocation GROUP / LEAF',id(2));
        if(reason==='account')await choose(v,'Payment Account',id(21));
        if(reason==='refresh')await click(v,'Refresh');
        if(reason==='session')v.auth.sessionEpoch++;
        if(reason==='role')v.auth.user.role='VIEWER';
        if(reason==='unmount')v.unmount();
        await v.flush();assert.equal(signal.aborted,true);finish({blob:new Blob(['stale']),filename:'stale.csv'});await v.flush();assert.equal(v.calls.downloads.length,0);
    });
});
test('Collapse and drill-down selection do not cancel Summary export or send new filters',async()=>{
    let finish;await view({exportRequest:()=>new Promise(r=>finish=r)},async v=>{
        await click(v,'Download CSV');v.root.querySelector('button[aria-label="Collapse Belanja"]').click();await v.flush();
        await click(v,'Lihat transaksi scope ini');assert.equal(v.calls.exports[0].signal.aborted,false);assert.deepEqual(v.calls.exports[0].filters,{month:'2026-11'});
        finish({blob:new Blob(['bytes']),filename:'cash-out.csv'});await v.flush();assert.equal(v.calls.downloads.length,1);
    });
});
for(const status of [400,401,403,404,429,500,503])test('CSV error '+status+' keeps financial data and sanitizes feedback',()=>view({exportRequest:async()=>{throw new ApiError(status,status===500?'EXPORT_DATA_INVALID':'UNKNOWN','PRIVATE database message');}},async v=>{
    await click(v,'Download CSV');assert.doesNotMatch(v.root.textContent,/PRIVATE/);assert.equal(v.calls.downloads.length,0);
    if(status===401){assert.equal(v.auth.isAuthenticated,false);assert.deepEqual(v.calls.routes.at(-1),{name:'login',query:{redirect:'/reports/cash-out-summary'}});}
    else{assert.equal(v.root.querySelector('.report-kpis strong').textContent,'Rp1.000');assert.ok(v.root.querySelector('[role="alert"]'));if(status===403)assert.equal(button(v,'Download CSV').disabled,true);}
}));
test('Cash Out download uses authenticated same-origin GET and preserves opaque CSV bytes; link/URL cleaned',async()=>{
    const saved={fetch:globalThis.fetch,create:URL.createObjectURL,revoke:URL.revokeObjectURL,click:dom.window.HTMLAnchorElement.prototype.click},events=[],bytes=Buffer.from('\uFEFF"record_type","key","value"\r\n"SUMMARY","totals.totalCashOut","9007199254740991"\r\n');let received;
    try{
        globalThis.fetch=async(url,options)=>{assert.equal(url,'/api/v1/reports/cash-out-summary/export.csv?month=2026-11&rootAllocationId='+id(2)+'&accountId='+id(21));assert.equal(options.credentials,'same-origin');assert.equal(options.method,'GET');assert.equal(options.cache,'no-store');assert.equal(options.redirect,'error');assert.equal(options.headers.Accept,'text/csv');assert.ok(options.signal instanceof AbortSignal);assert.equal(options.body,undefined);return new Response(bytes,{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="zhr-finance-cash-out-summary.csv"'}});};
        URL.createObjectURL=blob=>{received=blob;events.push('create');return 'blob:synthetic-cash-out';};URL.revokeObjectURL=url=>{assert.equal(url,'blob:synthetic-cash-out');events.push('revoke');};
        dom.window.HTMLAnchorElement.prototype.click=function(){assert.equal(this.download,'zhr-finance-cash-out-summary.csv');assert.equal(this.href,'blob:synthetic-cash-out');assert.equal(this.hidden,true);assert.ok(this.isConnected);events.push('click');};
        await view({exportRequest:reportExport.requestReportCsv,exportSave:reportExport.saveReportCsv},async v=>{
            await choose(v,'Allocation GROUP / LEAF',id(2));await choose(v,'Payment Account',id(21));await click(v,'Download CSV');await new Promise(r=>setTimeout(r,10));await v.flush();
            assert.deepEqual(Buffer.from(await received.arrayBuffer()),bytes);assert.deepEqual(events,['create','click','revoke']);assert.equal(document.querySelector('a[download]'),null);assert.equal(v.calls.downloads.length,1);
        });
    }finally{globalThis.fetch=saved.fetch;URL.createObjectURL=saved.create;URL.revokeObjectURL=saved.revoke;dom.window.HTMLAnchorElement.prototype.click=saved.click;}
});

const modal = v => v.root.querySelector('[role="dialog"]');
async function openRow(v, name) {
    const trigger = v.host.querySelector(`button[aria-label="Lihat transaksi ${name}"]`);assert.ok(trigger);trigger.focus();trigger.click();await v.flush();return trigger;
}
for(const [name,allocation,total,count] of [['Material',2,'Rp600',3],['Bahan A',3,'Rp300',2]])test('Real Headless modal opens '+name+' with named scope, month and authoritative totals',()=>view({},async v=>{
    const trigger=await openRow(v,name),dialog=modal(v);assert.ok(dialog);assert.equal(dialog.getAttribute('aria-modal'),'true');assert.equal(document.getElementById(dialog.getAttribute('aria-labelledby')).textContent,'Transaksi Cash Out');
    assert.match(dialog.querySelector('.detail-scope').textContent,new RegExp(name+'.*2026-11.*WIB'));assert.ok(dialog.querySelector('.detail-totals').textContent.includes(total));assert.equal(dialog.querySelectorAll('.transaction-table tbody tr').length,count);
    assert.deepEqual(v.calls.detail[0],{month:'2026-11',rootAllocationId:id(allocation),limit:50});assert.equal(v.host.querySelector('.transaction-table'),null);assert.equal(v.host.querySelector('.transaction-panel'),null);
    assert.equal(v.host.querySelector('.report-kpis strong').textContent,'Rp1.000');assert.ok(document.activeElement===dialog.querySelector('.transaction-modal-close'));assert.ok(trigger.isConnected);
}));
for(const close of ['X','Tutup','Escape'])test('Modal '+close+' closes, restores trigger focus, unlocks background and preserves Summary filters',()=>view({},async v=>{
    const before=v.calls.summary.length,trigger=await openRow(v,'Material'),dialog=modal(v);assert.ok(dialog);assert.equal(document.documentElement.style.overflow,'hidden');assert.equal(v.host.getAttribute('aria-hidden'),'true');
    if(close==='X')dialog.querySelector('.transaction-modal-close').click();else if(close==='Tutup')[...dialog.querySelectorAll('button')].find(b=>b.textContent==='Tutup').click();else document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
    await v.flush();assert.equal(modal(v),null);assert.equal(document.activeElement,trigger);assert.notEqual(document.documentElement.style.overflow,'hidden');assert.notEqual(v.host.getAttribute('aria-hidden'),'true');assert.equal(v.calls.summary.length,before);assert.equal(v.calls.detail.length,1);assert.equal(v.host.querySelector('select[aria-label="Allocation GROUP / LEAF"]').value,'');
}));
test('Dialog Tab focus guards keep keyboard traversal within its contents',()=>view({},async v=>{
    await openRow(v,'Material');const dialog=modal(v),guards=[...v.root.querySelectorAll('[data-headlessui-focus-guard]')];assert.ok(guards.length>=2);
    guards.at(-1).focus();await v.flush();assert.ok(dialog.contains(document.activeElement));
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true,cancelable:true}));guards[0].focus();await v.flush();assert.ok(dialog.contains(document.activeElement));
}));
test('Row scope never inherits global GROUP; current month/account are preserved',()=>view({},async v=>{
    await choose(v,'Allocation GROUP / LEAF',id(1));await choose(v,'Payment Account',id(20));v.host.querySelector('[data-month]').click();await v.flush();
    assert.equal(v.calls.detail.length,0);await openRow(v,'Bahan A');assert.deepEqual(v.calls.detail[0],{month:'2026-12',accountId:id(20),rootAllocationId:id(3),limit:50});
    await click(v,'Tutup');await click(v,'Lihat transaksi scope ini');assert.deepEqual(v.calls.detail[1],{month:'2026-12',accountId:id(20),rootAllocationId:id(1),limit:50});assert.match(modal(v).querySelector('.detail-scope').textContent,/Belanja/);
}));
test('Closing while loading aborts detail and ignores late results after another LEAF opens',async()=>{
    let resolve;await view({detail:q=>q.rootAllocationId===id(3)?new Promise(r=>resolve=()=>r(cashOutDetailFixture(q))):Promise.resolve(cashOutDetailFixture(q))},async v=>{
        await openRow(v,'Bahan A');assert.match(modal(v).textContent,/Memuat transaksi Cash Out/);assert.equal(modal(v).querySelector('.transaction-table'),null);assert.equal(modal(v).querySelector('.transaction-modal-body').getAttribute('aria-busy'),'true');
        const signal=v.calls.detailSignals[0];await click(v,'Tutup');assert.equal(signal.aborted,true);await openRow(v,'Konten');assert.equal(modal(v).querySelectorAll('tbody tr').length,1);resolve();await v.flush();
        assert.match(modal(v).querySelector('.detail-scope').textContent,/Konten/);assert.match(modal(v).querySelector('.detail-totals').textContent,/Rp400/);assert.ok(modal(v).querySelector('a').getAttribute('href').endsWith(id(104)));
    });
});
for(const changed of ['month','allocation','account'])test('Global '+changed+' change closes pending modal without issuing a replacement detail request',async()=>{
    let resolve;await view({detail:q=>new Promise(r=>resolve=()=>r(cashOutDetailFixture(q)))},async v=>{
        await openRow(v,'Material');const signal=v.calls.detailSignals[0];
        if(changed==='month'){v.host.querySelector('[data-month]').click();await v.flush();}else await choose(v,changed==='allocation'?'Allocation GROUP / LEAF':'Payment Account',id(changed==='allocation'?3:21));
        assert.equal(signal.aborted,true);assert.equal(modal(v),null);assert.equal(v.calls.detail.length,1);resolve();await v.flush();assert.equal(modal(v),null);assert.equal(v.root.querySelector('.transaction-table'),null);
    });
});
test('Opening a new scope resets a previously paged modal to the first cursor',()=>view({detail:q=>cashOutDetailFixture(q,{records:manyCashOutRecords(101)})},async v=>{
    await openRow(v,'Material');await click(v,'Next');await click(v,'Next');assert.match(modal(v).querySelector('.report-pagination').textContent,/Halaman 3/);await click(v,'Tutup');await openRow(v,'Bahan A');assert.equal(v.calls.detail.at(-1).cursor,undefined);assert.match(modal(v).querySelector('.report-pagination').textContent,/Halaman 1/);assert.equal([...modal(v).querySelectorAll('button')].find(b=>b.textContent==='Previous').disabled,true);
}));
for(const outcome of ['401','403','unmount','session'])test('Pending modal '+outcome+' clears private rows, closes and cannot restore stale state',async()=>{
    let resolve,reject;await view({detail:()=>new Promise((r,j)=>{resolve=r;reject=j;})},async v=>{
        await openRow(v,'Bahan A');const signal=v.calls.detailSignals[0];
        if(outcome==='401'||outcome==='403'){reject(new ApiError(+outcome,'REQUEST_ERROR','PRIVATE'));await v.flush();assert.equal(modal(v),null);assert.equal(v.root.querySelector('.report-kpis'),null);if(outcome==='401')assert.equal(v.calls.routes.at(-1).name,'login');}
        else{if(outcome==='unmount')v.unmount();else v.auth.sessionEpoch++;await v.flush();assert.equal(signal.aborted,true);resolve(cashOutDetailFixture({month:'2026-11',rootAllocationId:id(3),limit:50}));await v.flush();assert.equal(modal(v),null);}
        assert.equal(document.querySelector('[role="dialog"]'),null);assert.notEqual(document.documentElement.style.overflow,'hidden');assert.ok(!v.root.textContent.includes('PRIVATE'));
    });
});
test('Modal responsive layout uses reliable Headless container classes and a separately scrollable body/table',()=>{
    const t=descriptor.template.content,css=descriptor.styles[0].content;assert.match(t,/max-w-\[920px\]/);assert.match(t,/max-h-\[85vh\]/);assert.match(t,/DialogPanel[^>]*flex-col[^>]*overflow-hidden/);assert.match(css,/transaction-modal-body\{min-height:0;overflow-y:auto/);assert.match(css,/transaction-modal-footer[^}]*flex-shrink:0/);assert.match(css,/@media\(max-width:767px\).*transaction-modal-header/);assert.doesNotMatch(t,/<section[^>]*transaction-panel/);
});
test('Pagination controls stay mounted while awaiting a cursor page, and closing cancels it',async()=>{
    let finish;await view({detail:q=>q.cursor?new Promise(r=>finish=()=>r(cashOutDetailFixture(q,{records:manyCashOutRecords()}))):cashOutDetailFixture(q,{records:manyCashOutRecords()})},async v=>{
        await openRow(v,'Bahan A');const next=[...modal(v).querySelectorAll('button')].find(b=>b.textContent==='Next');next.focus();next.click();await v.flush();
        assert.equal([...modal(v).querySelectorAll('button')].find(b=>b.textContent==='Next'),next);assert.equal(next.disabled,true);assert.equal(modal(v).querySelector('.transaction-table'),null);const signal=v.calls.detailSignals.at(-1);
        await click(v,'Tutup');assert.equal(signal.aborted,true);finish();await v.flush();assert.equal(modal(v),null);
    });
});
test('Shared page ownership never reaches the real teleported transaction modal',()=>view({},async v=>{
    v.host.classList.add('shell-content');const page=v.host.querySelector('.cash-out-summary-page');page.classList.add('shell-page');
    assert.equal(v.root.querySelectorAll('.shell-content > .shell-page').length,1);await openRow(v,'Material');const dialog=modal(v);
    assert.equal(dialog.closest('.shell-content'),null);assert.equal(dialog.querySelector('.transaction-modal-body').closest('.shell-page'),null);
    assert.equal(v.root.querySelectorAll('.shell-content > .shell-page').length,1);await click(v,'Tutup');assert.equal(modal(v),null);
}));

test('CO-03 reversal-only month keeps nonzero activity, negative net and drilldown while gross chart is empty',async()=>{
    const {cashOutReadFixture,cashOutReadId}=await import('../../api/test-support/cash-out-revision-fixtures.js');
    const {summaryMemoryRepository}=await import('../../api/test-support/cash-out-summary-fixture.js');
    const f=cashOutReadFixture({corrections:0,terminalReversal:true});f.original.postedAt=new Date('2026-10-01');f.reversal.postedAt=f.reversal.transactionAt=new Date('2026-11-02');
    const root=cashOutReadId(700),fixture={control:{_id:'GLOBAL',revision:1,fenceVersion:1},transactions:f.records,physicalEntries:f.physical,allocationEntries:f.allocations,
        accounts:[{_id:f.original.accountId,code:'CASH',name:'Synthetic cash',type:'CASH',status:'INACTIVE'}],
        allocations:[{_id:root,parentId:null,name:'Current group',nodeKind:'GROUP',status:'ACTIVE'},{_id:f.original.allocationId,parentId:root,name:'Current leaf',nodeKind:'LEAF',status:'ARCHIVED'}]};
    const repo=summaryMemoryRepository({fixture}).repo;repo.now=()=>new Date('2026-12-01');
    await view({summary:q=>repo.read(q),detail:q=>repo.readTransactions({...q,limit:String(q.limit)})},async v=>{
        assert.match(v.root.textContent,/Net Cash Out -Rp100.*1 aktivitas \(1 reversal\)/);
        assert.equal(v.root.querySelector('svg[role="img"]'),null);assert.match(v.root.textContent,/Tidak ada debit Cash Out untuk distribusi gross/);
        await click(v,'Lihat transaksi scope ini');assert.match(v.root.querySelector('[role="dialog"]').textContent,/Cash Out Reversal · IN/);
        assert.equal(v.root.querySelectorAll('[role="dialog"] tbody tr').length,1);
    });
});
