import { cashOutReportingKeys, readCashOutReporting, cashInReportingKeys, readCashInReporting } from './transaction-read-contract.js';
import { apiRequest, ApiError } from './api.js';
const TYPES = ['CASH_IN', 'CASH_OUT', 'BOOK_TRANSFER', 'ALLOCATION_REALLOCATION','CASH_IN_REVERSAL','CASH_OUT_REVERSAL'];
const invalid = () => { throw new ApiError(502, 'INVALID_RESPONSE', 'Respons Overview tidak valid atau tidak lengkap.'); };
const id = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value);
const text = value => typeof value === 'string' && value.trim().length > 0;
const integer = value => Number.isSafeInteger(value) && value >= 0;
function exact(value, keys) { if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) invalid(); }
function date(value) { if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) invalid(); }
function sum(rows, field) { let total = 0; for (const row of rows) { if (!integer(row[field]) || total > Number.MAX_SAFE_INTEGER - row[field]) invalid(); total += row[field]; } return total; }
export function currentWibMonth(now = new Date()) { return new Date(now.getTime() + 7 * 3600000).toISOString().slice(0, 7); }
export function parseDashboard(data, month) {
    exact(data, [...cashInReportingKeys(data),...cashOutReportingKeys(data),'snapshotAt','month','periodStart','periodEndExclusive','timezone','physicalTotal','allocationTotal','physicalAccounts','allocationLeaves','allocationGroups','activity','netExternalMovement','recentTransactions']);
    date(data.snapshotAt); date(data.periodStart); date(data.periodEndExclusive);
    if (data.month !== month || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || +month.slice(0,4)<1000 || +month.slice(0,4)>9998 || data.timezone !== 'Asia/Jakarta') invalid();
    const year=+month.slice(0,4),m=+month.slice(5);
    if (data.periodStart !== new Date(Date.UTC(year,m-1,1)-7*3600000).toISOString() || data.periodEndExclusive !== new Date(Date.UTC(year,m,1)-7*3600000).toISOString()) invalid();
    for (const key of ['physicalAccounts','allocationLeaves','allocationGroups','activity','recentTransactions']) if (!Array.isArray(data[key])) invalid();
    const accounts = new Set();
    for (const row of data.physicalAccounts) {
        exact(row,['accountId','code','name','type','status','balance']);
        if (!id(row.accountId) || accounts.has(row.accountId) || !text(row.code) || !text(row.name) || !['BANK','CASH','MARKETPLACE'].includes(row.type) || !['ACTIVE','INACTIVE'].includes(row.status) || !integer(row.balance)) invalid();
        accounts.add(row.accountId);
    }
    const nodes = new Map(), groupIds = new Set(data.allocationGroups.map(row=>row.allocationId));
    for (const row of [...data.allocationGroups,...data.allocationLeaves]) {
        exact(row,['allocationId','parentId','name','status','balance','path']);
        if (!id(row.allocationId) || nodes.has(row.allocationId) || !text(row.name) || !['ACTIVE','INACTIVE','ARCHIVED'].includes(row.status) || !integer(row.balance) || !Array.isArray(row.path) || !row.path.length) invalid();
        nodes.set(row.allocationId,row);
    }
    for (const row of nodes.values()) {
        if (row.parentId === null ? !groupIds.has(row.allocationId) : !id(row.parentId) || !groupIds.has(row.parentId)) invalid();
        const seen=new Set();
        row.path.forEach((part,index)=>{
            exact(part,['id','name']); const node=nodes.get(part.id);
            if (!node || seen.has(part.id) || part.name!==node.name || node.parentId !== (index ? row.path[index-1].id : null) || (index<row.path.length-1 && !groupIds.has(part.id))) invalid();
            seen.add(part.id);
        });
        if (row.path.at(-1).id!==row.allocationId) invalid();
    }
    for (const group of data.allocationGroups) {
        if (sum(data.allocationLeaves.filter(leaf=>leaf.path.slice(0,-1).some(p=>p.id===group.allocationId)),'balance')!==group.balance) invalid();
    }
    if (sum(data.physicalAccounts,'balance')!==data.physicalTotal || sum(data.allocationLeaves,'balance')!==data.allocationTotal) invalid();
    const types = new Set();
    for (const row of data.activity) {
        exact(row,['type','count','amount']);
        if (!TYPES.includes(row.type) || types.has(row.type) || !integer(row.count) || !integer(row.amount) || (row.count===0 && row.amount!==0) || row.amount<row.count) invalid();
        types.add(row.type);
    }
    const cashIn=readCashInReporting(data,data.activity.find(r=>r.type==='CASH_IN')),cashOut=readCashOutReporting(data,data.activity.find(r=>r.type==='CASH_OUT'));
    if(![4,5,6].includes(types.size)||!['CASH_IN','CASH_OUT','BOOK_TRANSFER','ALLOCATION_REALLOCATION'].every(type=>types.has(type))||
        types.has('CASH_IN_REVERSAL')&&(data.activity.find(r=>r.type==='CASH_IN_REVERSAL').amount!==cashIn.reversalDebits.amount||data.activity.find(r=>r.type==='CASH_IN_REVERSAL').count!==cashIn.reversalDebits.count)||
        !types.has('CASH_IN_REVERSAL')&&cashIn.reversalDebits.count!==0||!Number.isSafeInteger(data.netExternalMovement)||
        BigInt(data.netExternalMovement)!==BigInt(cashIn.netCashIn)-BigInt(cashOut.netCashOut))invalid();
    if(types.has('CASH_OUT_REVERSAL')?(data.activity.find(r=>r.type==='CASH_OUT_REVERSAL').amount!==cashOut.reversalCredits.amount||data.activity.find(r=>r.type==='CASH_OUT_REVERSAL').count!==cashOut.reversalCredits.count):cashOut.reversalCredits.count!==0)invalid();
    if (data.recentTransactions.length>10) invalid();
    const recent=new Set();let previous;
    for (const row of data.recentTransactions) {
        exact(row,['id','transactionNo','type','status','amount','postedAt',...(Object.hasOwn(row,'correctionTransactionId')?['correctionTransactionId']:[])]);if(row.correctionTransactionId!==undefined&&(row.type!=='CASH_OUT'||!id(row.correctionTransactionId)))invalid();date(row.postedAt);
        if (!id(row.id) || recent.has(row.id) || !text(row.transactionNo) || !TYPES.includes(row.type) || row.status!=='POSTED' || !integer(row.amount) || row.amount===0 || (previous && (row.postedAt>previous.postedAt || (row.postedAt===previous.postedAt && row.id>previous.id)))) invalid();
        recent.add(row.id);previous=row;
    }
    return data;
}
export async function readDashboard(month) {
    if (typeof month!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new TypeError('Pilih bulan YYYY-MM.');
    return parseDashboard(await apiRequest(`/api/v1/dashboard/overview?${new URLSearchParams({month})}`),month);
}
