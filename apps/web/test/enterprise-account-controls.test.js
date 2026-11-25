import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse, compileScript, compileTemplate, compileStyle } from '@vue/compiler-sfc';
import { renderToString } from '@vue/server-renderer';
import * as Vue from 'vue';
import * as HeadlessUI from '@headlessui/vue';
import * as Icons from 'lucide-vue-next';

const paths = ['views/PhysicalAccountsView.vue', 'components/ui/AppSelect.vue', 'components/accounts/AccountFormDialog.vue'];
const descriptors = new Map();
for (const path of paths) {
 const filename = new URL(`../src/${path}`, import.meta.url);
 const { descriptor, errors } = parse(readFileSync(filename, 'utf8'));
 descriptors.set(path, descriptor);
 test(`${path} template and scoped styling compile`, () => {
  assert.deepEqual(errors, []);
  const script = compileScript(descriptor, { id: 'enterprise-test' });
  const template = compileTemplate({ source: descriptor.template.content, filename: filename.pathname, id: 'enterprise-test', compilerOptions: { bindingMetadata: script.bindings } });
  assert.deepEqual(template.errors, []);
  for (const style of descriptor.styles) assert.deepEqual(compileStyle({ source: style.content, filename: filename.pathname, id: 'data-v-enterprise-test', scoped: style.scoped }).errors, []);
 });
}
const select = descriptors.get('components/ui/AppSelect.vue');
async function renderSelect(props, showOptions = false) {
 const script = compileScript(select, { id: 'enterprise-select' });
 const code = script.content.replace(/^import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/gm, (_m, bindings, source) => `const ${bindings} = imports[${JSON.stringify(source)}];`).replace('export default', 'return');
 const component = new Function('imports', code)({ vue: Vue, '@headlessui/vue': HeadlessUI, 'lucide-vue-next': Icons });
 const template = compileTemplate({ source: showOptions ? select.template.content.replace(/<Transition[\s\S]*?>/, '').replace('</Transition>', '').replace('<ListboxOptions', '<ListboxOptions static') : select.template.content, filename: 'AppSelect.vue', id: 'enterprise-select', compilerOptions: { mode: 'function', bindingMetadata: script.bindings } });
 component.render = new Function('Vue', template.code)(Vue);
 return renderToString(Vue.createSSRApp(component, props));
}
const options = [{ value: '', label: 'Semua tipe' }, { value: 'BANK', label: 'Bank pilihan' }];
test('Real Headless UI select retains selected label and Headless UI label primitive', async () => {
 const html = await renderSelect({ modelValue: 'BANK', label: 'Account Type', options });
 assert.match(html, /Bank pilihan/);
 assert.match(html, /Account Type/);
 assert.match(html, /aria-haspopup="listbox"/);
 // Label registration is mounted-DOM behavior; SSR only verifies the Headless label primitive.
 assert.match(html, /<label id="headlessui-listbox-label-/);
 assert.match(html, /class="app-select /);
});
test('Select retains truthful fallback for unmatched identity', async () => {
 assert.match(await renderSelect({ modelValue: 'missing', label: 'Account', options }), /Select option/);
});
test('Select preserves disabled Headless UI button', async () => {
 assert.match(await renderSelect({ modelValue: 'BANK', label: 'Account', options, disabled: true }), /<button[^>]*disabled/);
});
test('Physical Accounts filters have one label per select and preserve both update handlers', () => {
 const template = descriptors.get('views/PhysicalAccountsView.vue').template.content;
 assert.equal((template.match(/label="Account Type"/g) ?? []).length, 1);
 assert.equal((template.match(/label="Status"/g) ?? []).length, 1);
 assert.doesNotMatch(template, /for="account-(type|status)-filter"/);
 assert.match(template, /@update:model-value="setTypeFilter"/);
 assert.match(template, /@update:model-value="setStatusFilter"/);
});
test('Account directory retains role gates, loading/error states and keyboard-scroll region', () => {
 const template = descriptors.get('views/PhysicalAccountsView.vue').template.content;
 assert.match(template, /auth.canManageAccounts/);
 assert.match(template, /v-if="loading"/);
 assert.match(template, /v-else-if="errorMessage"/);
 assert.match(template, /v-else-if="items.length === 0"/);
 assert.match(template, /aria-label="Account Directory" tabindex="0"/);
});
test('Dialog retains validation, submit prevention, busy guard and immutable edit identity', () => {
 const template = descriptors.get('components/accounts/AccountFormDialog.vue').template.content;
 assert.match(template, /@submit.prevent="handleSubmit"/);
 assert.match(template, /:disabled="submitting \|\| isUnchanged"/);
 assert.match(template, /:aria-invalid="!!fieldErrors.name"/);
 assert.match(template, /v-if="!isCreate && account"/);
 assert.match(template, /@close="requestClose"/);
});
test('Shared select styling uses opt-in pilot tokens with original Tailwind fallbacks', () => {
 const css = select.styles[0].content;
 assert.match(css, /var\(--app-select-radius, var\(--radius-sm\)\)/);
 assert.match(css, /var\(--app-select-menu-shadow, var\(--shadow-lg\)\)/);
 assert.match(css, /:deep\(\.app-select-trigger\)/);
 assert.match(css, /var\(--app-select-label-gap, 8px\)/);
});


test('Unmatched/empty selection uses explicit muted placeholder styling', async () => {
 const html = await renderSelect({ modelValue: '', label: 'Account Type', options: options.slice(1) });
 assert.match(html, /class="app-select-value[^"]*app-select-placeholder[^"]*">Select option/);
 const css = select.styles[0].content;
 assert.match(css, /\.app-select-placeholder\s*\{[^}]*color: var\(--color-text-muted\)/);
 assert.match(css, /font-size: var\(--secondary-size\)/);
 assert.match(css, /font-weight: 400/);
});
test('Valid selection inherits normal value styling even when label equals placeholder text', async () => {
 const html = await renderSelect({ modelValue: 'BANK', label: 'Account', options: [{value:'BANK',label:'Select option'}] });
 assert.match(html, />Select option<\/span>/);
 assert.doesNotMatch(html, /app-select-placeholder/);
});
test('An explicit empty-valued filter option remains a selected value', async () => {
 const html = await renderSelect({ modelValue: '', label: 'Account', options });
 assert.match(html, /Semua tipe/);
 assert.doesNotMatch(html, /app-select-placeholder/);
});
test('Disabled unmatched selection preserves disabled color instead of placeholder style', async () => {
 const html = await renderSelect({ modelValue: 'missing', label: 'Account', options, disabled: true });
 assert.match(html, /<button[^>]*disabled/);
 assert.match(html, /Select option/);
 assert.doesNotMatch(html, /app-select-placeholder/);
});


test('Pilot focus uses a 2px border with no ring and compensates inner spacing', () => {
 const dialog = descriptors.get('components/accounts/AccountFormDialog.vue');
 const page = descriptors.get('views/PhysicalAccountsView.vue');
 assert.doesNotMatch(dialog.template.content, /focus:ring-/);
 for (const descriptor of [dialog, page]) {
  const css = descriptor.styles[0].content;
  assert.match(css, /:deep\(\.app-select-trigger:focus:not\(:disabled\)\)/);
  assert.match(css, /border: 2px solid var\(--color-primary\); outline: none; box-shadow: none; padding-inline: calc\(var\(--space-3\) - 1px\)/);
 }
 assert.match(dialog.styles[0].content, /textarea:focus:not\(:disabled\)\s*\{ padding-block: calc\(var\(--space-2\) - 1px\)/);
 assert.match(dialog.styles[0].content, /\[aria-invalid="true"\]:focus:not\(:disabled\)\s*\{ border-color: var\(--color-danger\)/);
 // Shared control keeps its original keyboard treatment outside the scoped pilot.
 assert.match(select.template.content, /focus-visible:ring-2/);
});


test('Explicit placeholder is trigger-only and never a Listbox option or checkmark', async () => {
 const html=await renderSelect({modelValue:'',label:'Account',placeholder:'Select Physical Account',options:[{value:'real-account',label:'BANK-123 — Nama rekening'}]},true);
 assert.equal((html.match(/Select Physical Account/g)??[]).length,1);
 const list=html.slice(html.indexOf('<ul'));
 assert.doesNotMatch(list,/Select Physical Account/);
 assert.match(list,/BANK-123 — Nama rekening/);
 assert.doesNotMatch(list,/aria-selected="true"|lucide-check/);
});
test('Actual selected option receives checkmark and selected semantics',async()=>{
 const html=await renderSelect({modelValue:'real-account',label:'Account',placeholder:'Select Physical Account',options:[{value:'real-account',label:'BANK-123 — Nama rekening'}]},true);
 assert.match(html,/aria-selected="true"/);assert.match(html,/lucide-check/);assert.doesNotMatch(html,/app-select-placeholder/);
});
test('Custom placeholder does not discard legitimate empty-string filter option',async()=>{
 const html=await renderSelect({modelValue:'',label:'Filter',placeholder:'Choose',options},true);
 assert.match(html,/Semua tipe/);assert.match(html,/aria-selected="true"/);assert.match(html,/lucide-check/);assert.doesNotMatch(html,/>Choose</);
});
