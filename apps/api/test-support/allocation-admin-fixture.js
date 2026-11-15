// In-memory transaction simulation only; not proof of MongoDB atomicity or locking.
import { ObjectId } from 'mongodb';
import { AllocationRepository } from '../src/modules/allocations/allocation-repository.js';
import { AllocationPolicyRepository } from '../src/modules/allocations/allocation-policy-repository.js';
import { AllocationAdminService } from '../src/modules/allocations/allocation-admin-service.js';

export const ROOT = new ObjectId('507f1f77bcf86cd799439011');
export const LEAF = new ObjectId('507f1f77bcf86cd799439012');
export const ACTOR = new ObjectId('507f1f77bcf86cd799439013');
export function clone(value) {
    if (value instanceof ObjectId) return new ObjectId(value.toHexString());
    if (value instanceof Date) return new Date(value);
    if (Array.isArray(value)) return value.map(clone);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k,v]) => [k,clone(v)]));
    return value;
}
const equal = (a,b) => a instanceof ObjectId ? a.equals(b) : a === b;
function matches(row, filter) {
    return Object.entries(filter).every(([key,value]) => {
        if (value && typeof value === 'object' && !(value instanceof ObjectId)) {
            return Object.entries(value).every(([op,bound]) => op === '$exists' ? Object.hasOwn(row,key) === bound : op === '$lt' ? row[key] < bound : op === '$gte' ? row[key] >= bound : false);
        }
        return equal(row[key],value);
    });
}
export function command(operation, extras = {}, serial = 1) {
    return { operation, requestId: `123e4567-e89b-42d3-a456-${String(serial).padStart(12,'0')}`, expectedHierarchyRevision: 2, ...extras };
}
export function adminFixture({ clock, diagnostic } = {}) {
    const principal = { _id: ACTOR, role: 'ADMIN', status: 'ACTIVE' };
    const node = (id,nodeKind,parentId,name) => ({_id:id,nodeKind,parentId,name,description:'',status:'ACTIVE',version:1,hierarchyVersion:0});
    const state = { allocations: [node(ROOT,'GROUP',null,'Root'),node(LEAF,'LEAF',ROOT,'Leaf')],
        allocation_hierarchy_control: [{_id:'GLOBAL',revision:2,fenceVersion:0}],
        allocation_policy_state: [{_id:'GLOBAL',lastVersion:0,activeVersion:null,activePolicyId:null}],
        allocation_policy_versions: [],allocation_audits: [],allocation_policy_audits: [],allocation_admin_requests: [],
        physical_balances: [{balance:75000}],allocation_balances:[{balance:75000}],physical_ledgers:[],allocation_ledgers:[] };
    const calls = [], faults = { write:null, retry:false, unknown:null, lookup:false, indexes:true };
    let committedVersion = 0, transactionCount = 0;
    const errorUnknown = () => Object.assign(new Error('unknown commit'),{hasErrorLabel:label=>label==='UnknownTransactionCommitResult'});
    const client = {
        options: { socketTimeoutMS: 1000, serverSelectionTimeoutMS: 1000, waitQueueTimeoutMS: 1000,
            connectTimeoutMS: 1000, maxAdaptiveRetries: 0, retryReads: false, retryWrites: false },
        startSession() {
            calls.push(['startSession']);
            const transient = () => Object.assign(new Error('write conflict'), { code: 112, hasErrorLabel: label => label === 'TransientTransactionError' });
            const session = { active: false, data: null, dirty: false, unknown: false,
                inTransaction() { return this.active; },
                startTransaction(options) {
                    if (this.active) throw new Error('Nested transaction');
                    if (options.readConcern.level !== 'snapshot' || options.writeConcern.w !== 'majority') throw new Error('Bad transaction options');
                    calls.push(['transactionOptions', clone(options)]); transactionCount++;
                    this.active = true; this.data = clone(state); this.dirty = false; this.base = committedVersion; this.unknown = false;
                },
                async commitTransaction() {
                    calls.push(['commit']);
                    if (this.unknown) throw errorUnknown();
                    if (faults.retry) { faults.retry = false; throw transient(); }
                    if (this.base !== committedVersion && this.dirty) throw transient();
                    const unknown = faults.unknown; faults.unknown = null;
                    if (unknown !== 'absent' && this.dirty) { for (const key of Object.keys(state)) state[key] = clone(this.data[key]); committedVersion++; }
                    this.active = false;
                    faults.onCommit?.();
                    if (unknown) { this.unknown = true; throw errorUnknown(); }
                },
                async abortTransaction() { calls.push(['abort']); this.active = false; this.data = null; },
                async endSession() { if (this.active) await this.abortTransaction(); calls.push(['endSession']); },
                async withTransaction(callback, options) {
                    // Legacy wrapper simulation only. New admin runner uses the
                    // public start/commit/abort methods directly.
                    for (let attempt = 0; attempt < 3; attempt++) {
                        this.startTransaction(options);
                        try { const result = await callback(); await this.commitTransaction(); return result; }
                        catch (error) { await this.abortTransaction(); if (!error.hasErrorLabel?.('TransientTransactionError') || attempt === 2) throw error; }
                    }
                }
            }; return session;
        },
        db(){return {collection(name){
            function rows(options={},write=false) {
                calls.push([name,write?'write':'read',Boolean(options.session)]);
                calls.push(['ioOptions', name, options]);
                faults.onIO?.(name, write, options);
                options.signal?.throwIfAborted();
                if (write && options.session) options.session.dirty = true;
                if(write && !options.session?.active)throw new Error('Write outside transaction');
                if(write && faults.write?.(name))throw new Error('Injected write failure');
                if(!options.session && name==='allocation_admin_requests' && faults.lookup && transactionCount)throw new Error('Lookup unavailable');
                const data=options.session?options.session.data:state;
                if(!Object.hasOwn(data,name))throw new Error(`Unexpected collection ${name}`);
                return data[name];
            }
            function update(row,change){
                if(!row)return;
                for(const [k,v]of Object.entries(change.$set??{}))row[k]=clone(v);
                for(const [k,v]of Object.entries(change.$inc??{}))row[k]=(row[k]??0)+v;
            }
            return {
                listIndexes(){return {toArray:async()=>Array.isArray(faults.indexes)?faults.indexes:faults.indexes?[{key:{actorId:1,requestId:1},unique:true}]:[]};},
                async findOne(filter,options){return clone(rows(options).find(row=>matches(row,filter))??null);},
                find(filter,options){let result=clone(rows(options).filter(row=>matches(row,filter)));const cursor={
                    sort(fields){result.sort((a,b)=>{for(const [k,d]of Object.entries(fields)){const x=a[k]?.toHexString?.()??a[k],y=b[k]?.toHexString?.()??b[k];if(x<y)return -d;if(x>y)return d;}return 0;});return cursor;},
                    toArray:async()=>result};return cursor;},
                async insertOne(record,options){record={...record,_id:record._id??new ObjectId()};const data=rows(options,true);
                    if(data.some(row=>equal(row._id,record._id)||(name==='allocation_policy_versions'&&row.version===record.version)||(name==='allocation_admin_requests'&&equal(row.actorId,record.actorId)&&row.requestId===record.requestId))) {
                        const keyPattern = name === 'allocation_policy_versions' ? {version:1} : name === 'allocation_admin_requests' ? {actorId:1,requestId:1} : {_id:1};
                        const keyValue = Object.fromEntries(Object.keys(keyPattern).map(key=>[key,record[key]]));
                        throw Object.assign(new Error('duplicate'),{code:11000,keyPattern,keyValue});
                    }
                    data.push(clone(record));return {insertedId:record._id};},
                async updateOne(filter,change,options){const row=rows(options,true).find(row=>matches(row,filter));update(row,change);return {matchedCount:row?1:0};},
                async findOneAndUpdate(filter,change,options){const row=rows(options,true).find(row=>matches(row,filter));update(row,change);return clone(row??null);}
            };
        }};}
    };
    const allocations=new AllocationRepository({client,databaseName:'memory'}),policies=new AllocationPolicyRepository({client,databaseName:'memory',allocations});
    const service=new AllocationAdminService({client,databaseName:'memory',allocations,policies,clock,diagnostic});
    return {state,principal,client,allocations,policies,service,calls,faults,
        run:cmd=>service.execute({principal,command:cmd}),
        shares:{name:'Policy',shares:[{allocationId:ROOT,basisPoints:10000},{allocationId:LEAF,basisPoints:10000}]}};
}
