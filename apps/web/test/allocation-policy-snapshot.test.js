import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse, compileScript, compileTemplate, compileStyle } from '@vue/compiler-sfc';
import { renderToString } from '@vue/server-renderer';
import * as Vue from 'vue';
import * as format from '../src/utils/allocation-settings-format.js';
const filename = new URL('../src/components/allocations/AllocationPolicySnapshot.vue', import.meta.url);
const { descriptor, errors } = parse(readFileSync(filename, 'utf8'));
assert.deepEqual(errors, []);
const script = compileScript(descriptor, { id: 'policy-snapshot-test' });
const code = script.content.replace(/^import (.+) from ['"]([^'"]+)['"];?$/gm, (_match, bindings, source) => `const ${bindings} = imports[${JSON.stringify(source)}];`).replace('export default', 'return');
const component = new Function('imports', code)({ '../../utils/allocation-settings-format.js': format });
const template = compileTemplate({ source: descriptor.template.content, filename: filename.pathname, id: 'policy-snapshot-test', compilerOptions: { mode: 'function', bindingMetadata: script.bindings } });
assert.deepEqual(template.errors, []);
component.render = new Function('Vue', template.code)(Vue);
const root = '507f1f77bcf86cd799439011', leaf = '507f1f77bcf86cd799439012';
const policy = () => ({ id: '507f1f77bcf86cd799439013', name: 'Immutable snapshot', version: 7, createdAt: '2026-11-15T00:00:00.000Z', rows: [
    { allocationId: root, parentId: null, depth: 0, nodeKind: 'GROUP', name: 'Root group', basisPoints: 10000 },
    { allocationId: leaf, parentId: root, depth: 12, nodeKind: 'LEAF', name: 'Long historical leaf '.repeat(15), basisPoints: 1234 }
] });
const render = props => renderToString(Vue.createSSRApp(component, props));
test('Compact snapshot preserves ordered complete entries, original shares and full technical identities', async () => {
    const value = policy(), original = JSON.stringify(value), html = await render({ policy: value });
    assert.ok(html.indexOf('Root group') < html.indexOf('Long historical leaf'));
    assert.equal((html.match(/class="policy-node /g) ?? []).length, 2);
    assert.match(html, /100%/); assert.match(html, /10000 bps/); assert.match(html, /12\.34%/); assert.match(html, /1234 bps/);
    assert.ok(html.includes(value.rows[1].name)); assert.match(html, /padding-left:192px/);
    assert.ok(html.includes(root)); assert.ok(html.includes(leaf)); assert.ok(html.includes(value.id));
    assert.match(html, /Level 12/); assert.match(html, /Detail node/); assert.match(html, /Detail policy/);
    assert.doesNotMatch(html, /<details[^>]*\sopen(?:[\s=>])/);
    assert.doesNotMatch(html, />ACTIVE</); assert.equal(JSON.stringify(value), original);
});
for (const state of ['CURRENT', 'STALE']) test(`Active ${state} summary uses authoritative revision and historical policy data`, async () => {
    const html = await render({ policy: policy(), activeState: { state, hierarchyRevision: 19, activeHierarchyRevision: state === 'CURRENT' ? 19 : 18 } });
    assert.match(html, />ACTIVE</); assert.ok(html.includes(state)); assert.match(html, /Policy version 7/);
    assert.match(html, /2026-11-15 07:00:00 WIB/); assert.match(html, /Hierarchy revision \(active policy read\): 19/);
    if (state === 'STALE') assert.match(html, /role="alert"/);
});
test('Snapshot scoped styles compile with desktop-only compact tree and accessible details focus', () => {
    for (const style of descriptor.styles) assert.deepEqual(compileStyle({ source: style.content, filename: filename.pathname, id: 'data-v-policy-snapshot-test', scoped: true }).errors, []);
});
