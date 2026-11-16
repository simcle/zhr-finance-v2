import { apiRequest, ApiError } from './api.js';
import { parsePolicy, parseActive } from './allocation-settings.js';
export const policyAdminAllowed = auth => auth.isAuthenticated === true && auth.user?.role === 'ADMIN' && /^[a-f0-9]{24}$/.test(auth.user?.id ?? '');
const id = v => typeof v === 'string' && /^[a-f0-9]{24}$/.test(v);
const integer = (v, min = 0) => Number.isSafeInteger(v) && v >= min;
const counter = (v, min = 0) => integer(v, min) && v < Number.MAX_SAFE_INTEGER;
const invalid = () => { throw new TypeError('Data policy tidak valid.'); };
const badResponse = () => { throw new ApiError(502, 'INVALID_RESPONSE', 'Respons administrasi policy tidak valid.'); };
function exact(v, keys) { if (!v || Object.getPrototypeOf(v) !== Object.prototype || Object.keys(v).length !== keys.length || keys.some(k => !Object.hasOwn(v,k))) invalid(); }
export function percentToBasisPoints(value) {
    if (typeof value !== 'string' || !/^\d{1,3}(?:[.,]\d{1,2})?$/.test(value.trim())) invalid();
    const [whole, fraction = ''] = value.trim().replace(',', '.').split('.');
    const bps = Number(BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')));
    if (bps > 10000) invalid(); return bps;
}
export function parseExampleRupiah(value) {
    if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) invalid();
    const amount = Number(value.trim()); if (!integer(amount)) invalid(); return amount;
}
export function eligiblePolicyNodes(hierarchy) {
    const eligible = new Set();
    return (hierarchy?.rows ?? []).filter(n => {
        if (n.status !== 'ACTIVE' || (n.parentId !== null && !eligible.has(n.parentId))) return false;
        eligible.add(n.id); return true;
    });
}
export function policyDraft(name, shares) {
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 120 || !Array.isArray(shares) || !shares.length) invalid();
    const seen = new Set();
    const input = { name: name.trim(), shares: shares.map(s => {
        exact(s, ['allocationId', 'basisPoints']);
        if (!id(s.allocationId) || seen.has(s.allocationId) || !integer(s.basisPoints) || s.basisPoints > 10000) invalid();
        seen.add(s.allocationId); return { allocationId: s.allocationId, basisPoints: s.basisPoints };
    }) };
    return input;
}
export function validatePolicyEditor(name, values, hierarchy) {
    const nodes = eligiblePolicyNodes(hierarchy), errors = {}, structuralErrors = {}, groups = new Map();
    if (!name.trim() || name.trim().length > 120) errors.name = 'Nama policy harus berisi 1–120 karakter.';
    if (!nodes.length || !nodes.some(n => n.nodeKind === 'LEAF')) errors.hierarchy = 'Hierarchy ACTIVE harus memiliki LEAF.';
    const shares = nodes.map(n => {
        const value = values[n.id] ?? ''; let basisPoints, issue;
        if (typeof value === 'string' && !value.trim()) { issue = 'missing'; errors[n.id] = 'Share belum diisi.'; }
        else try { basisPoints = percentToBasisPoints(value); } catch { issue = 'invalid'; errors[n.id] = 'Persentase tidak valid. Gunakan 0–100, maksimal 2 desimal.'; }
        const key = n.parentId ?? 'ROOT'; if (!groups.has(key)) groups.set(key, []); groups.get(key).push({ ...n, basisPoints, issue });
        return { allocationId: n.id, basisPoints };
    });
    for (const n of nodes) if (n.nodeKind === 'GROUP' && !groups.has(n.id)) {
        structuralErrors[n.id] = 'GROUP ACTIVE belum memiliki child ACTIVE yang eligible.';
        errors.hierarchy = 'Setiap GROUP ACTIVE memerlukan child ACTIVE yang eligible; hierarchy harus memiliki LEAF.';
    }
    const totals = [...groups].map(([parentId, siblings]) => {
        const complete = siblings.every(n => n.basisPoints !== undefined), total = siblings.reduce((sum,n) => sum + (n.basisPoints ?? 0), 0);
        return { parentId, label: parentId === 'ROOT' ? 'ROOT' : nodes.find(n => n.id === parentId)?.name, total, complete,
            missing: siblings.filter(n => n.issue === 'missing').length, invalid: siblings.filter(n => n.issue === 'invalid').length,
            ids: siblings.map(n => n.id), valid: complete && total === 10000 };
    });
    if (totals.some(g => g.complete && !g.valid)) errors.totals = 'Setiap kelompok sibling harus berjumlah tepat 100%.';
    return { nodes, totals, structuralErrors, errors, input: Object.keys(errors).length ? null : policyDraft(name, shares) };
}
export function parseAdministrationContext(response) {
    try {
        exact(response,['data']); const s=response.data;
        exact(s,['hierarchyRevision','lastVersion','activePolicyId','activeVersion','activeHierarchyRevision','activationRevision']);
        if (!['hierarchyRevision','lastVersion','activationRevision'].every(k=>integer(s[k]))) invalid();
        if (s.activePolicyId === null ? s.activeVersion !== null || s.activeHierarchyRevision !== null : !id(s.activePolicyId) || !integer(s.activeVersion,1) || s.activeVersion>s.lastVersion || !integer(s.activeHierarchyRevision) || s.activeHierarchyRevision>s.hierarchyRevision) invalid();
        return { ...s };
    } catch { return badResponse(); }
}
export function validatePolicyAttempt(a) {
    exact(a,['operation','version','body']); const b=a.body;
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(b?.requestId ?? '') || !counter(b.expectedHierarchyRevision)) invalid();
    if (a.operation === 'CREATE_POLICY_VERSION') {
        exact(b,['requestId','expectedHierarchyRevision','expectedLastVersion','input']); exact(b.input,['name','shares']);
        if (a.version !== null || !counter(b.expectedLastVersion)) invalid(); policyDraft(b.input.name,b.input.shares);
    } else if (a.operation === 'ACTIVATE_POLICY') {
        exact(b,['requestId','expectedHierarchyRevision','expectedActiveVersion','expectedActivationRevision']);
        if (!counter(a.version,1) || !counter(b.expectedActivationRevision) || !(b.expectedActiveVersion === null || counter(b.expectedActiveVersion,1))) invalid();
    } else invalid();
    return JSON.parse(JSON.stringify(a));
}
export function createPolicyAdminClient(request = apiRequest) {
    return {
        active: async () => parseActive(await request('/api/v1/allocations/policies/active')),
        context: async () => parseAdministrationContext(await request('/api/v1/allocations/policies/administration-context')),
        async detail(version) { if (!counter(version,1)) invalid(); const data=await request(`/api/v1/allocations/policies/versions/${version}`); try { exact(data,['policy']);const policy=parsePolicy(data.policy);if(policy.version!==version)invalid();return policy; } catch { return badResponse(); } },
        async preview(body) {
            exact(body,['expectedHierarchyRevision','amount','input']); if (!counter(body.expectedHierarchyRevision) || !integer(body.amount)) invalid();
            exact(body.input,['name','shares']); const input=policyDraft(body.input.name,body.input.shares);
            const response=await request('/api/v1/allocations/policies/preview',{method:'POST',body:{...body,input}});
            try {
                exact(response,['data']);const d=response.data;exact(d,['hierarchyRevision','amount','policy','distribution','totalAllocated']);exact(d.policy,['name','entries']);
                if (d.hierarchyRevision!==body.expectedHierarchyRevision || d.amount!==body.amount || d.totalAllocated!==body.amount || d.policy.name!==input.name) invalid();
                // Reuse the existing immutable-entry validator. Envelope metadata
                // below is internal validation scaffolding, never server state.
                const policy=parsePolicy({id:'000000000000000000000001',version:1,createdAt:'1970-01-01T00:00:00.000Z',...d.policy});
                if (policy.rows.length!==input.shares.length || policy.rows.some(n=>!input.shares.some(s=>s.allocationId===n.allocationId&&s.basisPoints===n.basisPoints))) invalid();
                const leaves=policy.rows.filter(n=>n.nodeKind==='LEAF'),seen=new Set();let total=0n;
                if (!Array.isArray(d.distribution)||d.distribution.length!==leaves.length) invalid();
                const distribution=d.distribution.map(row=>{exact(row,['allocationId','amount']);if (!leaves.some(n=>n.allocationId===row.allocationId)||seen.has(row.allocationId)||!integer(row.amount)) invalid();seen.add(row.allocationId);total+=BigInt(row.amount);return {...row};});
                if (total!==BigInt(body.amount)) invalid();return {hierarchyRevision:d.hierarchyRevision,amount:d.amount,policy:{name:policy.name,rows:policy.rows},distribution,totalAllocated:d.totalAllocated};
            } catch { return badResponse(); }
        },
        async execute(attempt) {
            const a=validatePolicyAttempt(attempt),create=a.operation==='CREATE_POLICY_VERSION';
            const response=await request(create?'/api/v1/allocations/policies/versions':`/api/v1/allocations/policies/versions/${a.version}/activation`,{method:'POST',body:a.body});
            const d=response?.data,r=d?.result;
            if (!d || d.requestId!==a.body.requestId || d.operation!==a.operation || typeof d.replayed!=='boolean' || d.historical!==true || typeof d.changed!=='boolean' || !id(r?.targetId) || !integer(r.version,1) || !integer(r.hierarchyRevision) || !integer(r.activationRevision) || (create?(!d.changed||r.version!==a.body.expectedLastVersion+1):r.version!==a.version)) return badResponse();
            return {requestId:d.requestId,operation:d.operation,replayed:d.replayed,historical:true,changed:d.changed,result:{targetId:r.targetId,version:r.version,hierarchyRevision:r.hierarchyRevision,activationRevision:r.activationRevision}};
        }
    };
}
export const policyAdminClient = createPolicyAdminClient();
