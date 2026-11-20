import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildReallocationReview } from '../src/utils/reallocation-review.js';
import { reallocationGuard } from '../src/services/reallocation-access.js';
const source = '507f1f77bcf86cd799439011', destination = '507f1f77bcf86cd799439014';
const catalog = [{id:source}, {id:destination}];
const form = () => ({sourceAllocationId:source,destinationAllocationId:destination,amount:'5000',transactionLocal:'2026-11-20T10:30',description:' Move '});
test('Review uses only catalog identities, exact integer amount, WIB conversion and immutable snapshot', () => {
    const input = form(), before = structuredClone(input);
    const review = buildReallocationReview(input,catalog);
    assert.deepEqual(input,before); assert.equal(Object.isFrozen(review),true);
    assert.equal(review.transactionAt,'2026-11-20T03:30:00.000Z'); assert.equal(review.amount,5000); assert.equal(review.description,'Move');
    assert.deepEqual(Object.keys(review).sort(),['sourceAllocationId','destinationAllocationId','amount','transactionAt','description','idempotencyKey'].sort());
    input.amount='6000'; assert.equal(review.amount,5000);
});
for (const [field,value] of [['sourceAllocationId',''],['destinationAllocationId',source],['destinationAllocationId','507f1f77bcf86cd799439099'],['amount','0'],['amount','1.5'],['transactionLocal','2026-02-30T10:00'],['description','a'.repeat(501)]]) {
    test(`Review rejects invalid ${field} before creating an intent`, () => {
        assert.throws(()=>buildReallocationReview({...form(),[field]:value},catalog),error=>error.field === (field === 'transactionLocal' ? 'transactionAt' : field));
    });
}
test('Missing eligible catalog never permits review or fabricated GROUP selection', () => {
    assert.throws(()=>buildReallocationReview(form(),[]));
    assert.throws(()=>buildReallocationReview({...form(),sourceAllocationId:'507f1f77bcf86cd799439040'},catalog));
});
for (const role of ['ADMIN','FINANCE','VIEWER']) test(`Route authorization ${role}`, async () => {
    let restored=0;
    const result=await reallocationGuard({isAuthenticated:true,user:{role},restoreSession:async()=>{restored++;}}, {fullPath:'/reallocation'});
    assert.equal(restored,1); assert.deepEqual(result,role === 'VIEWER' ? {name:'overview'} : true);
});
test('Anonymous route redirects to login preserving target', async () => {
    assert.deepEqual(await reallocationGuard({isAuthenticated:false,restoreSession:async()=>{}},{fullPath:'/reallocation'}),{name:'login',query:{redirect:'/reallocation'}});
});
test('Router and sidebar wire the new authenticated route without an upcoming placeholder', () => {
    const router=readFileSync(new URL('../src/router/index.js',import.meta.url),'utf8');
    const app=readFileSync(new URL('../src/App.vue',import.meta.url),'utf8');
    assert.match(router,/path: '\/reallocation'.*name: 'reallocation'.*component: ReallocationView/);
    assert.match(router,/beforeEnter: to => reallocationGuard/);
    assert.match(app, /v-if="auth.canManageAccounts"\s+to="\/reallocation"/);
    assert.doesNotMatch(app,/Allocation Reallocation/);
});
