import { cashOutSummaryGuard } from '../src/services/cash-out-summary-report.js';
import { allocationMovementReportGuard } from '../src/services/allocation-movement-report.js';
import { allocationReportGuard } from '../src/services/allocation-balance-report.js';
import { accountMovementReportGuard } from '../src/services/account-movement-report.js';
import { accountBalanceReportGuard } from '../src/services/account-balance-report.js';
import { cashFlowGuard } from '../src/services/cash-flow-report.js';
import { bookTransferGuard } from '../src/services/book-transfer-access.js';
import { reallocationGuard } from '../src/services/reallocation-access.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as Vue from 'vue';
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc';
import { ApiError } from '../src/services/api.js';
import { parseHierarchy, parsePolicy, parseActive, createAllocationSettingsReader } from '../src/services/allocation-settings.js';
import * as access from '../src/services/allocation-settings-access.js';
import * as workspace from '../src/services/allocation-settings-workspace.js';
import * as format from '../src/utils/allocation-settings-format.js';

function compile(path, imports) {
    const {descriptor,errors}=parse(readFileSync(new URL(path,import.meta.url),'utf8')); assert.deepEqual(errors,[]);
    const script=compileScript(descriptor,{id:path});
    const template=compileTemplate({source:descriptor.template.content,filename:path,id:path,compilerOptions:{mode:'function',bindingMetadata:script.bindings}});
    assert.deepEqual(template.errors,[]);
    const code=script.content.replace(/^import (.+) from ['"]([^'"]+)['"];?$/gm,(_match,bindings,source)=>bindings.startsWith('{')
        ? `const ${bindings.replace(/\bas\b/g, ':')} = imports[${JSON.stringify(source)}];`
        : `const ${bindings} = imports[${JSON.stringify(source)}].default;`).replace('export default','return');
    const component=new Function('imports',code)(imports); component.render=new Function('Vue',template.code)(Vue); return component;
}
const host=(type,text='')=>({type,text,children:[],parent:null,props:{}});
const renderer=Vue.createRenderer({
    createElement:type=>host(type),createText:text=>host('#text',text),createComment:text=>host('#comment',text),
    insert(node,parent,anchor=null){if(node.parent)node.parent.children.splice(node.parent.children.indexOf(node),1);const i=anchor?parent.children.indexOf(anchor):-1;parent.children.splice(i<0?parent.children.length:i,0,node);node.parent=parent;},
    remove(node){if(node.parent)node.parent.children.splice(node.parent.children.indexOf(node),1);},
    setText(node,text){node.text=text;},setElementText(node,text){node.text=text;node.children=[];},
    parentNode:node=>node.parent,nextSibling:node=>node.parent?.children[node.parent.children.indexOf(node)+1]??null,
    patchProp(node,key,_old,value){node.props[key]=value;}
});
const text=node=>node.type==='#comment'?'':node.text+node.children.map(text).join(' ');
function find(node,predicate){if(predicate(node))return node;for(const child of node.children){const result=find(child,predicate);if(result)return result;}return null;}
async function flush(){for(let i=0;i<12;i++)await Promise.resolve();await Vue.nextTick();}
const ROOT='507f1f77bcf86cd799439011',LEAF='507f1f77bcf86cd799439012',POLICY='507f1f77bcf86cd799439013';
const policy=()=>({id:POLICY,version:1,name:'Historical policy',createdAt:'2026-11-13T18:30:00.000Z',entries:[
    {allocationId:ROOT,parentId:null,nodeKind:'GROUP',name:'Historical group',basisPoints:10000},
    {allocationId:LEAF,parentId:ROOT,nodeKind:'LEAF',name:'Historical leaf',basisPoints:10000}
]});
const hierarchy=()=>({hierarchyRevision:2,items:[{id:ROOT,name:'Current group',description:'Group metadata',nodeKind:'GROUP',parentId:null,status:'ACTIVE',version:2,children:[
    {id:LEAF,name:'Current leaf',description:'',nodeKind:'LEAF',parentId:ROOT,status:'INACTIVE',version:3,children:[]}
]}]});
const active=(state='STALE')=>({policyState:{state,activePolicyId:state==='NONE'?null:POLICY,activeVersion:state==='NONE'?null:1,
    activeHierarchyRevision:state==='NONE'?null:state==='STALE'?1:2,hierarchyRevision:2},policy:state==='NONE'?null:policy()});
async function view(options={},run){
    const calls={reads:[],invalidations:0,navigation:0};
    const auth=Vue.reactive({sessionEpoch:1,isAuthenticated:options.anonymous?false:true,user:{role:options.role??'ADMIN'},invalidateSession(){calls.invalidations++;this.sessionEpoch++;this.isAuthenticated=false;this.user=null;}});
    const reader=options.request ? createAllocationSettingsReader(options.request) : {hierarchy:async()=>parseHierarchy(hierarchy()),active:async()=>parseActive(active(options.mode)),versions:async()=>[parsePolicy(policy())],version:async()=>parsePolicy(policy()),...options.reader};
    for(const key of Object.keys(reader)){const original=reader[key];reader[key]=async(...args)=>{calls.reads.push([key,...args]);return original(...args);};}
    const snapshot=compile('../src/components/allocations/AllocationPolicySnapshot.vue',{'../../utils/allocation-settings-format.js':format});
    const component=compile('../src/views/AllocationSettingsView.vue',{
        vue:Vue,'vue-router':{useRouter:()=>({replace:async()=>{calls.navigation++;assert.equal(auth.isAuthenticated,false);if(options.navigationFails)throw new Error('navigation failed');}})},
        '../stores/auth.js':{useAuthStore:()=>auth},'../components/allocations/AllocationHierarchyAdmin.vue':{default:{render:()=>null}},'../components/allocations/AllocationPolicyAdmin.vue':{default:{render:()=>null}},'../components/allocations/AllocationPolicySnapshot.vue':{default:snapshot},
        '../services/allocation-settings.js':{allocationSettingsReader:reader},'../services/allocation-settings-access.js':access,
        '../services/allocation-settings-workspace.js':workspace,'../utils/allocation-settings-format.js':format
    });
    const root=host('root'),vnode=Vue.createVNode(component);renderer.render(vnode,root);await flush();
    const v={close:()=>renderer.render(null,root),root,calls,auth,state:vnode.component.setupState.state,text:()=>text(root),
        async click(label){const button=find(root,n=>n.type==='button'&&text(n).trim()===label);assert.ok(button,`Missing ${label}`);await button.props.onClick();await flush();}};
    try{await run(v);}finally{renderer.render(null,root);}
}
for(const role of ['ADMIN','FINANCE'])test(`${role} read workspace renders full hierarchy and historical snapshot without policy mutation controls`,async()=>view({role},async v=>{
    assert.match(v.text(),/Current group/);assert.match(v.text(),/Current leaf/);assert.match(v.text(),/INACTIVE/);assert.match(v.text(),/Group metadata/);
    assert.ok(v.text().includes(ROOT));assert.ok(v.text().includes(LEAF));assert.match(v.text(),/Hierarchy revision:\s*2/);assert.match(v.text(),/Node metadata version: 3/);
    assert.match(v.text(),/Level 1/);assert.match(v.text(),/Historical leaf/);assert.match(v.text(),/100%/);assert.match(v.text(),/10000 bps/);
    for(const action of ['Save','Activate','Delete','Edit'])assert.equal(find(v.root,n=>n.type==='button'&&text(n).includes(action)),null);
    assert.equal(find(v.root,n=>['input','select','textarea','form'].includes(n.type)),null);
    assert.deepEqual(v.calls.reads.map(c=>c[0]).sort(),['active','hierarchy','versions']);
}));
for(const options of [{role:'VIEWER'},{anonymous:true}])test(`Vue denies ${options.role??'anonymous'} and performs no reads`,async()=>view(options,async v=>{
    assert.match(v.text(),/Akses ditolak/);assert.deepEqual(v.calls.reads,[]);assert.equal(find(v.root,n=>n.type==='ul'),null);
}));
for(const mode of ['CURRENT','STALE','NONE'])test(`Vue active ${mode} uses distinct state and revision labels`,async()=>view({mode},async v=>{
    assert.ok(v.text().includes(mode));assert.match(v.text(),/Active hierarchy revision:/);
    if(mode==='STALE'){assert.match(v.text(),/Cash In dapat diblokir/);assert.match(v.text(),/Historical leaf/);}
    if(mode==='CURRENT')assert.match(v.text(),/Konfigurasi policy sesuai/);
    if(mode==='NONE'){assert.match(v.text(),/Belum ada policy aktif/);assert.ok(!v.text().includes('Historical leaf'));}
}));
test('Vue empty hierarchy/history has clear empty states without fabricated data',async()=>view({reader:{hierarchy:async()=>({hierarchyRevision:0,rows:[]}),versions:async()=>[],active:async()=>parseActive(active('NONE'))}},async v=>{
    assert.match(v.text(),/Belum ada Allocation hierarchy/);assert.match(v.text(),/Belum ada policy version/);assert.ok(!v.text().includes(ROOT));
}));
test('Vue corruption displays error without masking it as NONE',async()=>view({reader:{active:async()=>{throw new ApiError(500,'ALLOCATION_DATA_INVALID','Konfigurasi korup');}}},async v=>{
    assert.match(v.text(),/ALLOCATION_DATA_INVALID/);assert.ok(!v.text().includes('Belum ada policy aktif'));assert.match(v.text(),/Current leaf/);
}));
test('Vue loading state is visible, then resolves to data',async()=>{
    let resolve;await view({reader:{hierarchy:()=>new Promise(r=>{resolve=r;})}},async v=>{
        assert.match(v.text(),/Memuat Allocation Settings/);assert.equal(v.state.loading,true);
        resolve(parseHierarchy(hierarchy()));await flush();assert.equal(v.state.loading,false);assert.match(v.text(),/Current leaf/);
    });
});
test('Vue explicit historical inspection uses detail endpoint and immutable names',async()=>view({},async v=>{
    await v.click('Lihat snapshot 1');assert.deepEqual(v.calls.reads.at(-1).slice(0,2),['version',1]);
    assert.match(v.text(),/Historical snapshot · Version 1/);assert.equal(v.state.detail.rows[1].name,'Historical leaf');
    assert.match(v.text(),/2026-11-14 01:30:00 WIB/);assert.match(v.text(),/ACTIVE \(STALE\)/);
}));
test('Vue detail failure is separate from active policy and can retry explicitly',async()=>{
    let count=0;await view({reader:{version:async()=>{if(++count===1)throw new ApiError(404,'NOT_FOUND','Snapshot missing');return parsePolicy(policy());}}},async v=>{
        await v.click('Lihat snapshot 1');assert.match(v.text(),/NOT_FOUND/);assert.equal(v.state.detail,null);
        await v.click('Lihat snapshot 1');assert.equal(v.state.detail.version,1);assert.ok(!v.text().includes('NOT_FOUND'));
    });
});
for(const status of [401,403])test(`Vue HTTP ${status} hides read data and handles auth lifecycle despite failed navigation`,async()=>view({navigationFails:true,reader:{active:async()=>{throw new ApiError(status,'DENIED','Denied');}}},async v=>{
    assert.match(v.text(),/Akses ditolak/);assert.ok(!v.text().includes('Current leaf'));assert.equal(v.state.active,null);
    assert.equal(v.calls.invalidations,status===401?1:0);assert.equal(v.calls.navigation,status===401?1:0);
}));
test('Vue Refresh clears old detail and retries read failures',async()=>{
    let count=0;await view({reader:{hierarchy:async()=>{if(++count===1)throw new Error('Offline');return parseHierarchy(hierarchy());}}},async v=>{
        assert.match(v.text(),/Data tidak dapat dimuat/);await v.click('Refresh');assert.match(v.text(),/Current leaf/);assert.ok(!v.text().includes('Data tidak dapat dimuat'));
    });
});
test('Vue text rendering never interprets snapshot names as HTML',async()=>{
    const p=policy();p.name='<script>unsafe</script>';await view({reader:{active:async()=>({...parseActive(active()),policy:parsePolicy(p)})}},async v=>{
        assert.ok(v.text().includes('<script>unsafe</script>'));assert.equal(find(v.root,n=>n.type==='script'),null);
    });
});
test('Actual router and sidebar wire the dedicated permission without account permission shortcuts',()=>{
    const router=readFileSync(new URL('../src/router/index.js',import.meta.url),'utf8');
    const app=readFileSync(new URL('../src/App.vue',import.meta.url),'utf8');
    assert.match(router,/path: '\/allocation-settings'[\s\S]*?component: AllocationSettingsView,[\s\S]*?requiresAuth: true[\s\S]*?beforeEnter: to => allocationSettingsGuard\(useAuthStore\(\), to\)/);
    assert.match(app,/v-if="canReadAllocationSettings\(auth\)"\s+to="\/allocation-settings"/);
    assert.ok(!readFileSync(new URL('../src/views/AllocationSettingsView.vue',import.meta.url),'utf8').includes('canManageAccounts'));
});
test('Actual same-origin API client issues only GET for every settings endpoint',async()=>{
    const original=globalThis.fetch,calls=[];
    globalThis.fetch=async(path,options)=>{
        calls.push({path,options});assert.equal(options.method,'GET');assert.equal(options.credentials,'same-origin');assert.equal(options.cache,'no-store');assert.equal(options.body,undefined);
        const data=path.endsWith('/hierarchy')?hierarchy():path.endsWith('/active')?active():path.endsWith('/versions/1')?{policy:policy()}:
            {items:[policy()],pagination:{limit:50,skip:0,total:1,hasNext:false,nextSkip:null,catalogVersion:'a'.repeat(64)}};
        return {ok:true,status:200,headers:{get:()=> 'application/json'},json:async()=>data};
    };
    try{const reader=createAllocationSettingsReader();await reader.hierarchy();await reader.active();await reader.versions();await reader.version(1);assert.equal(calls.length,4);}finally{globalThis.fetch=original;}
});
for (const identity of ['ADMIN', 'FINANCE', 'VIEWER', 'anonymous']) test(`Actual route registration enforces ${identity}`, async () => {
    const source = readFileSync(new URL('../src/router/index.js', import.meta.url), 'utf8');
    const auth = { isAuthenticated: identity !== 'anonymous', user: { role: identity }, restoreSession: async () => {} };
    const imports = {
        'vue-router': { createWebHistory: () => ({}), createRouter: options => options },
        '../stores/auth.js': { useAuthStore: () => auth },
        '../services/allocation-settings-access.js': access,
        '../services/reallocation-access.js': { reallocationGuard },
        '../services/book-transfer-access.js': { bookTransferGuard },
        '../services/cash-flow-report.js': { cashFlowGuard },
        '../services/account-balance-report.js': { accountBalanceReportGuard },
        '../services/allocation-movement-report.js': { allocationMovementReportGuard },
        '../services/account-movement-report.js': { accountMovementReportGuard },
        '../services/allocation-balance-report.js': { allocationReportGuard },
        '../services/cash-out-summary-report.js': { cashOutSummaryGuard }
    };
    const code = source.replace(/import\s+([\s\S]*?)\s+from\s+['"]([^'"]+)['"];?/g, (_match, bindings, path) => {
        if (path.endsWith('.vue')) return `const ${bindings.trim()} = {};`;
        return `const ${bindings.trim()} = imports[${JSON.stringify(path)}];`;
    }).replace('export default router;', 'return router;');
    const router = new Function('imports', code)(imports);
    const route = router.routes.find(item => item.path === '/allocation-settings');
    const cashOutSummary = router.routes.find(item => item.path === '/reports/cash-out-summary');
    assert.equal(cashOutSummary.meta.requiresAuth, true);
    assert.deepEqual(await cashOutSummary.beforeEnter({ fullPath: '/reports/cash-out-summary' }), identity === 'anonymous' ? { name: 'login', query: { redirect: '/reports/cash-out-summary' } } : identity === 'VIEWER' ? { name: 'overview' } : true);
    assert.equal(route.meta.requiresAuth, true);
    const result = await route.beforeEnter({ fullPath: '/allocation-settings' });
    assert.deepEqual(result, identity === 'anonymous' ? { name: 'login', query: { redirect: '/allocation-settings' } } : identity === 'VIEWER' ? { name: 'overview' } : true);
    const allocationMovement = router.routes.find(item => item.path === '/reports/allocation-movements');
    assert.equal(allocationMovement.meta.requiresAuth, true);
    assert.deepEqual(await allocationMovement.beforeEnter({ fullPath: '/reports/allocation-movements' }), identity === 'anonymous' ? { name: 'login', query: { redirect: '/reports/allocation-movements' } } : identity === 'VIEWER' ? { name: 'overview' } : true);
    const allocationReport = router.routes.find(item => item.path === '/reports/allocation-balances');
    assert.equal(allocationReport.meta.requiresAuth, true);
    assert.deepEqual(await allocationReport.beforeEnter({ fullPath: '/reports/allocation-balances' }), identity === 'anonymous' ? { name: 'login', query: { redirect: '/reports/allocation-balances' } } : identity === 'VIEWER' ? { name: 'overview' } : true);
    const movementReport = router.routes.find(item => item.path === '/reports/account-movements');
    assert.equal(movementReport.meta.requiresAuth, true);
    assert.deepEqual(await movementReport.beforeEnter({ fullPath: '/reports/account-movements' }), identity === 'anonymous' ? { name: 'login', query: { redirect: '/reports/account-movements' } } : identity === 'VIEWER' ? { name: 'overview' } : true);
    const balanceReport = router.routes.find(item => item.path === '/reports/account-balances');
    assert.equal(balanceReport.meta.requiresAuth, true);
    assert.deepEqual(await balanceReport.beforeEnter({ fullPath: '/reports/account-balances' }), identity === 'anonymous' ? { name: 'login', query: { redirect: '/reports/account-balances' } } : identity === 'VIEWER' ? { name: 'overview' } : true);
    const reporting = router.routes.find(item => item.path === '/reports/cash-flow');
    assert.equal(reporting.meta.requiresAuth, true);
    assert.deepEqual(await reporting.beforeEnter({ fullPath: '/reports/cash-flow' }), identity === 'anonymous' ? { name: 'login', query: { redirect: '/reports/cash-flow' } } : identity === 'VIEWER' ? { name: 'overview' } : true);
});

function deferredView(){let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};}
function settingsPage(skip=0){
    const count=skip===0?50:1;
    return {items:Array.from({length:count},(_,i)=>({...policy(),id:(51-skip-i).toString(16).padStart(24,'0'),version:51-skip-i})),
        pagination:{limit:50,skip,total:51,hasNext:skip===0,nextSkip:skip===0?50:null,catalogVersion:'a'.repeat(64)}};
}
for(const reason of ['logout','unmount'])test(`Vue ${reason} during page one prevents all continuation GETs`,async()=>{
    const first=deferredView(),requests=[];
    await view({request:async path=>{
        requests.push(path);
        if(path.endsWith('/hierarchy'))return hierarchy();if(path.endsWith('/active'))return active();
        const skip=Number(new URL(path,'http://local').searchParams.get('skip'));return skip===0?first.promise:settingsPage(skip);
    }},async v=>{
        assert.equal(v.state.loading,true);const before=requests.length;
        if(reason==='logout')v.auth.invalidateSession();else v.close();
        first.resolve(settingsPage());await flush();
        assert.equal(requests.length,before);assert.equal(requests.filter(path=>path.includes('/versions?')).length,1);
        assert.equal(v.state.versions,null);assert.deepEqual({...v.state.errors},{});
        if(reason==='logout')assert.match(v.text(),/Akses ditolak/);
    });
});
for(const order of [[403,401],[401,403]])test(`Vue parallel ${order.join(' then ')} preserves session invalidation and single login attempt`,async()=>{
    const a=deferredView(),b=deferredView();
    await view({navigationFails:true,reader:{hierarchy:()=>a.promise,active:()=>b.promise}},async v=>{
        a.reject(new ApiError(order[0],'DENIED','Denied'));await flush();
        b.reject(new ApiError(order[1],'DENIED','Denied'));await flush();
        assert.equal(v.auth.isAuthenticated,false);assert.equal(v.calls.invalidations,1);assert.equal(v.calls.navigation,1);
        assert.match(v.text(),/Akses ditolak/);assert.ok(!v.text().includes('Historical leaf'));assert.deepEqual({...v.state.errors},{});
    });
});
test('Vue same-user new login does not inherit old request 401 invalidation',async()=>{
    const old=deferredView();await view({reader:{active:()=>old.promise}},async v=>{
        const identity={...v.auth.user};v.auth.invalidateSession();v.auth.user=identity;v.auth.sessionEpoch++;v.auth.isAuthenticated=true;
        old.reject(new ApiError(401,'UNAUTHORIZED','Old session'));await flush();
        assert.equal(v.auth.isAuthenticated,true);assert.equal(v.calls.invalidations,1);assert.equal(v.calls.navigation,0);
        assert.equal(v.state.active,null);assert.deepEqual({...v.state.errors},{});
    });
});

test('Hierarchy distinguishes GROUP/LEAF and status while retaining deep names, IDs and parent relationships', async () => view({ reader: { hierarchy: async () => ({ hierarchyRevision: 8, rows: [
    { id: ROOT, parentId: null, depth: 0, name: 'Root GROUP', description: 'Root metadata', nodeKind: 'GROUP', status: 'ACTIVE', version: 2 },
    { id: LEAF, parentId: ROOT, depth: 12, name: 'Long child name '.repeat(20), description: 'Retained description', nodeKind: 'LEAF', status: 'INACTIVE', version: 3 }
] }) } }, async v => {
    const list = find(v.root, n => n.props['aria-label'] === 'Allocation hierarchy');
    const nodes = list.children.filter(n => n.type === 'li');
    assert.equal(nodes.length, 2);
    assert.equal(nodes[0].props['data-kind'], 'GROUP'); assert.equal(nodes[0].props['data-status'], 'ACTIVE');
    assert.equal(nodes[1].props['data-kind'], 'LEAF'); assert.equal(nodes[1].props['data-status'], 'INACTIVE');
    assert.match(text(nodes[1]), /Long child name/); assert.ok(text(nodes[1]).includes(LEAF));
    assert.ok(text(nodes[1]).includes(`Parent: ${ROOT}`)); assert.match(text(nodes[1]), /Level 12/);
    assert.equal(nodes[1].children[0].props.style.paddingLeft, '192px');
    assert.match(v.text(), /Hierarchy revision:\s*8/);
    assert.deepEqual(v.calls.reads.map(c => c[0]).sort(), ['active', 'hierarchy', 'versions']);
}));
