import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Vue from 'vue';
import * as HeadlessUI from '@headlessui/vue';
import * as Icons from 'lucide-vue-next';
import { renderToString } from '@vue/server-renderer';
import { parse, compileScript, compileTemplate, compileStyle } from '@vue/compiler-sfc';

const filename = new URL('../src/components/ui/AppMonthPicker.vue', import.meta.url);
const { descriptor, errors } = parse(readFileSync(filename, 'utf8'));
assert.deepEqual(errors, []);
const script = compileScript(descriptor, { id: 'month-picker-test' });
const template = compileTemplate({ source: descriptor.template.content, filename: filename.pathname, id: 'month-picker-test', compilerOptions: { mode: 'function', bindingMetadata: script.bindings } });
assert.deepEqual(template.errors, []);
const code = script.content.replace(/^import (.+) from ['"]([^'"]+)['"];?$/gm, (_match, bindings, source) => `const ${bindings.replace(/\bas\b/g, ':')} = imports[${JSON.stringify(source)}];`).replace('export default', 'return');
const instantiate = new Function('imports', code);
const renderTemplate = new Function('Vue', template.code)(Vue);
function hostNode(type, text = '') {
    return { type, tagName: type.toUpperCase(), text, children: [], parent: null, props: {}, listeners: {},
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


// Headless UI supplies open/close, Escape, outside click and focus management.
// This host tests the actual picker template and application behavior, not browser DOM behavior.
async function picker(value = '2026-11', disabled = false) {
 const updates = [], closes = [];
 const Popover = { setup: (_p, { slots }) => () => Vue.h('div', {}, slots.default({ close: target => closes.push(target) })) };
 const PopoverButton = { props: ['disabled'], setup: (p, { slots }) => () => Vue.h('button', { disabled: p.disabled }, slots.default?.()) };
 const PopoverPanel = { setup: (_p, { slots }) => () => Vue.h('div', {}, slots.default?.()) };
 const icon = { setup: () => () => Vue.h('svg') };
 const component = instantiate({ vue: Vue, '@headlessui/vue': { Popover, PopoverButton, PopoverPanel }, 'lucide-vue-next': { CalendarDays: icon, ChevronDown: icon, ChevronLeft: icon, ChevronRight: icon } });
 component.render = renderTemplate;
 const root = hostNode('root');
 const props = Vue.reactive({ modelValue: value, disabled });
 let vm;
 const parent = { setup: () => () => Vue.h(component, { ...props, ref: el => vm = el, 'onUpdate:modelValue': value => updates.push(value) }) };
 renderer.render(Vue.h(parent), root);
 await flush();
 // Script setup is private; access its state through the renderer's component subtree.
 const state = root._vnode.component.subTree.component.setupState;
 return { root, props, updates, closes, state, text: () => content(root), close: () => renderer.render(null, root) };
}
async function view(value, run, disabled = false) { const v = await picker(value, disabled); try { await run(v); } finally { v.close(); } }

test('Initial value displays Indonesian month and exactly one pressed month', async () => view('2026-11', async v => {
 assert.match(v.text(), /November 2026/);
 const selected = find(v.root, n => n.props['aria-pressed'] === true);
 assert.equal(content(selected), 'November');
 assert.equal(v.updates.length, 0);
}));
for (const value of ['', '2026-13', '2026-00', '2026-1', '2026-11-01', '0999-11', '9999-01']) {
 test(`Invalid month ${JSON.stringify(value)} has no fabricated selected value`, async () => view(value, async v => {
  assert.equal(v.state.selected, null);
  assert.equal(v.state.displayValue, 'Pilih bulan');
  assert.equal(find(v.root, n => n.props['aria-pressed'] === true), null);
  assert.deepEqual(v.updates, []);
 }));
}
test('Year navigation does not emit; selection emits exact YYYY-MM and closes toward trigger', async () => view('2026-11', async v => {
 find(v.root, n => n.props['aria-label'] === 'Tahun berikutnya').props.onClick();
 await flush();
 assert.equal(v.state.year, 2027);
 assert.deepEqual(v.updates, []);
 find(v.root, n => n.props['aria-label'] === 'Tahun sebelumnya').props.onClick();
 await flush();
 assert.equal(v.state.year, 2026);
 find(v.root, n => n.props['aria-label'] === 'Januari 2026').props.onClick();
 assert.deepEqual(v.updates, ['2026-01']);
 assert.equal(v.closes.length, 1);
 assert.ok(v.closes[0], 'close receives trigger for focus restoration');
}));
test('External v-model changes resynchronize year and label without emitting', async () => view('2026-11', async v => {
 v.props.modelValue = '2028-02'; await flush();
 assert.equal(v.state.year, 2028);
 assert.equal(v.state.displayValue, 'Februari 2028');
 assert.deepEqual(v.updates, []);
}));
test('Reopening restores the selected year without applying browsed year', async () => view('2026-11', async v => {
 v.state.year = 2029;
 v.state.resetYear();
 assert.equal(v.state.year, 2026);
 assert.deepEqual(v.updates, []);
}));
for (const [key, index, expected] of [['ArrowRight',11,0],['ArrowLeft',0,11],['ArrowDown',1,4],['ArrowUp',1,10],['Home',8,0],['End',0,11]]) {
 test(`Month keyboard ${key} moves focus without selecting`, async () => view('2026-11', async v => {
  const focused = [];
  v.state.monthButtons = Array.from({ length:12 }, (_, i) => ({ focus: () => focused.push(i) }));
  let prevented = false;
  v.state.moveFocus({key, preventDefault: () => prevented = true}, index);
  assert.deepEqual(focused, [expected]);
  assert.equal(prevented, true);
  assert.deepEqual(v.updates, []);
 }));
}
test('Escape and Tab are not intercepted by picker keyboard handling', async () => view('2026-11', async v => {
 for (const key of ['Escape','Tab','Enter',' ']) v.state.moveFocus({key, preventDefault: () => assert.fail('must delegate native/Headless key')}, 0);
 assert.deepEqual(v.updates, []);
}));
test('Disabled picker blocks selection and emitting even if handler called', async () => view('2026-11', async v => {
 v.state.selectMonth(0, () => assert.fail('must not close on disabled selection'));
 assert.deepEqual(v.updates, []);
}, true));
for (const [value, label] of [['1000-01','Tahun sebelumnya'],['9998-12','Tahun berikutnya']]) {
 test(`Year boundary ${value} is disabled`, async () => view(value, async v => {
  assert.equal(find(v.root, n => n.props['aria-label'] === label).props.disabled, true);
 }));
}


test('Real Headless UI rendering retains a scoped native positioning anchor', async () => {
 const component = instantiate({ vue: Vue, '@headlessui/vue': HeadlessUI, 'lucide-vue-next': Icons });
 component.__scopeId = 'data-v-month-layout';
 const compiled = compileTemplate({ source: descriptor.template.content.replace('<PopoverPanel focus', '<PopoverPanel static focus'), filename: filename.pathname, id: 'month-layout', scoped: true, compilerOptions: { mode: 'module', bindingMetadata: script.bindings } });
 assert.deepEqual(compiled.errors, []);
 const moduleCode = compiled.code.replace(/from ["']vue["']/g, `from ${JSON.stringify(import.meta.resolve('vue'))}`);
 component.render = (await import(`data:text/javascript;base64,${Buffer.from(moduleCode).toString('base64')}`)).render;
 const html = await renderToString(Vue.createSSRApp(component, { modelValue: '2026-11' }));
 assert.match(html, /<div class="month-picker" data-v-month-layout>/);
 assert.match(html, /<button[^>]*class="month-trigger"/);
 assert.match(html, /class="month-panel"/);
 const css = compileStyle({ source: descriptor.styles[0].content, filename: filename.pathname, id: 'data-v-month-layout', scoped: true });
 assert.deepEqual(css.errors, []);
 // The Headless UI button/panel don't inherit this SFC's scope attribute.
 // Their selectors must descend from the native scoped anchor, not require it on themselves.
 assert.match(css.code, /\.month-picker\[data-v-month-layout\] \.month-trigger\s*\{/);
 assert.match(css.code, /\.month-picker\[data-v-month-layout\] \.month-panel\s*\{/);
 assert.doesNotMatch(css.code, /\.month-trigger\[data-v-month-layout\]/);
});
