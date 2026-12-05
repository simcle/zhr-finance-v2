import { publicCashOutReporting, publicCashInReporting, publicMovementRevisionFields, CASH_IN_REPORTING_FIELDS } from './transaction-reporting-read.js';
import {parseCashFlowQuery} from './cash-flow-read-repository.js';
import {parseAccountBalanceQuery} from './account-balance-read-repository.js';
import {parseAccountMovementQuery} from './account-movement-read-repository.js';
import {parseAllocationReportQuery} from './allocation-report-read-repository.js';
import {parseAllocationMovementQuery} from './allocation-movement-read-repository.js';
import {publicCashFlow} from './cash-flow-read-routes.js';
import {publicAllocationReport} from './allocation-report-read-routes.js';
import {createExportContext,ExportCapacity,ReportExportError,EXPORT_MAX_ROWS} from './report-export-budget.js';
import {encodeReportCsv,CSV_SCHEMA_VERSION} from './report-export-csv.js';
import {parseCashOutSummaryQuery} from './cash-out-summary-domain.js';
import {CASH_OUT_SUMMARY_EXPORT_COLUMNS,cashOutSummaryExportRecords} from './cash-out-summary-export.js';
const column=(key,type='text',nullable=false)=>({key,type,nullable});
const movementColumns=counterparty=>['postedAt','postedAtWib','transactionId','transactionNo','type','direction',...['amount','sequence','balanceBefore','balanceAfter'].map(key=>column(key,'integer')),counterparty,...['category','resolutionState','reversesTransactionId','replacementTransactionId','correctionTransactionId','compensationTransactionId','operation','reason'].map(key=>column(key,'text',true))].map(value=>typeof value==='string'?column(value,'text',value===counterparty):value);
export const EXPORT_SCHEMAS=Object.freeze({
    'cash-flow':[column('date'),...['cashIn.amount','cashIn.count','cashOut.amount','cashOut.count','netExternalMovement',...['ordinaryCashIn','replacementCredits','grossCashIn','reversalDebits'].flatMap(key=>[key+'.amount',key+'.count']),'netCashIn',...['ordinaryCashOut','replacementDebits','grossCashOut','reversalCredits'].flatMap(key=>[key+'.amount',key+'.count']),'netCashOut'].map(key=>column(key,'integer'))],
    'account-balances':['accountId','code','name','type','status',column('balance','integer')].map(value=>typeof value==='string'?column(value):value),
    'account-movements':movementColumns('counterpartyAccountId'),
    allocations:['allocationId',column('parentId','text',true),column('depth','integer'),'nodeKind','name','status',column('leafBalanceRupiah','integer',true),column('groupRollupRupiah','integer',true)].map(value=>typeof value==='string'?column(value):value),
    'allocation-movements':movementColumns('counterpartyAllocationId'),
    'cash-out-summary':CASH_OUT_SUMMARY_EXPORT_COLUMNS
});
const filters={
    'cash-flow':['month'],'account-balances':['accountId','type','status'],
    'account-movements':['accountId','month'],allocations:['rootAllocationId'],'allocation-movements':['allocationId','month'],
    'cash-out-summary':['month','rootAllocationId','accountId']
};
export function parseExportQuery(report,query={}) {
    if(!Object.hasOwn(filters,report)||!query||Object.keys(query).some(key=>!filters[report].includes(key)))throw new ReportExportError('VALIDATION_ERROR',400);
    switch(report){
        case 'cash-flow':return parseCashFlowQuery(query);
        case 'account-balances':return parseAccountBalanceQuery(query);
        case 'account-movements':return parseAccountMovementQuery(query);
        case 'allocations':return parseAllocationReportQuery(query);
        case 'allocation-movements':return parseAllocationMovementQuery(query);
        case 'cash-out-summary':return parseCashOutSummaryQuery(query);
    }
}
const text=(key,value)=>({key,value,type:'text',nullable:value===null}),integer=(key,value)=>({key,value,type:'integer'});
const metric=(prefix,value)=>[integer(prefix+'.amount',value.amount),integer(prefix+'.count',value.count)];
function wib(value) {
    if(typeof value!=='string'||!Number.isFinite(Date.parse(value))||new Date(value).toISOString()!==value)throw new ReportExportError('EXPORT_DATA_INVALID',500);
    return new Date(Date.parse(value)+7*3600000).toISOString().replace('T',' ').replace('Z',' +07:00');
}
export function exportRecords(report,data,generatedAt,context,query) {
    if(report==='cash-out-summary')return cashOutSummaryExportRecords(data,generatedAt,context,query);
    if(report==='cash-flow')data=publicCashFlow(data);
    if(report==='allocations')data=publicAllocationReport(data);
    const metadata=[text('schemaVersion',['cash-flow','account-movements','allocation-movements'].includes(report)?'3':CSV_SCHEMA_VERSION),text('reportName',report),text('exportGeneratedAt',generatedAt),text('timezone','Asia/Jakarta'),text('currency','IDR')];
    const sourceMetadata=report==='cash-flow'?['month','periodStart','periodEndExclusive','cutoffExclusive','dateBasis','status']:['account-balances','allocations'].includes(report)?['snapshotAt']:['month','periodStart','periodEndExclusive','cutoffExclusive','snapshotAt','dateBasis','status','metadataBasis'];
    for(const key of sourceMetadata)metadata.push(text(key,data[key]));
    for(const entity of report==='account-movements'?['account']:report==='allocation-movements'?['allocation']:[])for(const [key,value] of Object.entries(data[entity])){
        const allowed=entity==='account'?['accountId','code','name','type','status']:['allocationId','parentId','name','nodeKind','status'];
        if(allowed.includes(key))metadata.push(text(entity+'.'+key,value));
    }
    let summary=[],details=[];
    if(report==='cash-flow'){
        summary=['cashIn','cashOut','bookTransfer','allocationReallocation'].flatMap(key=>metric('totals.'+key,data.totals[key]));
        summary.push(...['ordinaryCashIn','replacementCredits','grossCashIn','reversalDebits'].flatMap(key=>metric('totals.'+key,data.totals[key])),integer('totals.netCashIn',data.totals.netCashIn));
        summary.push(...['ordinaryCashOut','replacementDebits','grossCashOut','reversalCredits'].flatMap(key=>metric('totals.'+key,data.totals[key])),integer('totals.netCashOut',data.totals.netCashOut));
        summary.push(integer('totals.netExternalMovement',data.totals.netExternalMovement),integer('totals.transactionCount',data.totals.transactionCount));
        if(data.daily.length>31)throw new ReportExportError('EXPORT_TOO_LARGE');
        details=data.daily.map(row=>({date:row.date,'cashIn.amount':row.cashIn.amount,'cashIn.count':row.cashIn.count,'cashOut.amount':row.cashOut.amount,'cashOut.count':row.cashOut.count,netExternalMovement:row.netExternalMovement,...Object.fromEntries(['ordinaryCashIn','replacementCredits','grossCashIn','reversalDebits'].flatMap(key=>[[key+'.amount',row[key].amount],[key+'.count',row[key].count]])),netCashIn:row.netCashIn,...Object.fromEntries(['ordinaryCashOut','replacementDebits','grossCashOut','reversalCredits'].flatMap(key=>[[key+'.amount',row[key].amount],[key+'.count',row[key].count]])),netCashOut:row.netCashOut}));
    }else if(report==='account-balances'){
        metadata.push(text('metadataBasis','current'));
        for(const key of filters[report])metadata.push(text('appliedFilters.'+key,data.appliedFilters[key]));
        summary=['totalBalance','accountCount','activeAccountCount','inactiveAccountCount'].map(key=>integer(key,data[key]));details=data.rows;
    }else if(report==='allocations'){
        metadata.push(text('metadataBasis','current'),text('scope.kind',data.scope.kind),text('scope.rootAllocationId',data.scope.rootAllocationId),integer('hierarchyRevision',data.hierarchyRevision));
        summary=['totalLeafBalance','groupCount','leafCount'].map(key=>integer(key,data[key]));
        const ancestors=[];
        details=data.nodes.map(node=>{context.check();while(ancestors.length&&ancestors.at(-1)!==node.parentId)ancestors.pop();const depth=ancestors.length;if(node.nodeKind==='GROUP')ancestors.push(node.allocationId);return{allocationId:node.allocationId,parentId:node.parentId,depth,nodeKind:node.nodeKind,name:node.name,status:node.status,leafBalanceRupiah:node.nodeKind==='LEAF'?node.balance:null,groupRollupRupiah:node.nodeKind==='GROUP'?node.balance:null};});
    }else{
        const allocation=report==='allocation-movements';
        const keys=allocation?['cashIn','cashOut','reallocationIn','reallocationOut']:['externalCashIn','externalCashOut','transferIn','transferOut'];
        const cashIn=publicCashInReporting(data.totals,allocation?data.totals.cashIn:data.totals.externalCashIn);
        const cashOut=publicCashOutReporting(data.totals,allocation?data.totals.cashOut:data.totals.externalCashOut);
        summary=keys.flatMap(key=>metric('totals.'+key,data.totals[key]));
        summary.push(...['ordinaryCashIn','replacementCredits','grossCashIn','reversalDebits'].flatMap(key=>metric('totals.'+key,cashIn[key])),integer('totals.netCashIn',cashIn.netCashIn));
        summary.push(...['ordinaryCashOut','replacementDebits','grossCashOut','reversalCredits'].flatMap(key=>metric('totals.'+key,cashOut[key])),integer('totals.netCashOut',cashOut.netCashOut));
        for(const key of allocation?['netExternalAllocation','netAllocationMovement','movementCount','transactionCount']:['netExternalMovement','netAccountMovement','transactionCount'])summary.push(integer('totals.'+key,data.totals[key]));
        details=data.rows.map(row=>{context.check();return{...row,...Object.fromEntries(['category','resolutionState','reversesTransactionId','replacementTransactionId','correctionTransactionId','compensationTransactionId','operation','reason'].map(key=>[key,row[key]??null])),...publicMovementRevisionFields(row),postedAtWib:wib(row.postedAt)};});
    }
    if(!Array.isArray(details)||details.length>EXPORT_MAX_ROWS||data.pagination?.hasMore)throw new ReportExportError('EXPORT_TOO_LARGE');
    return{columns:EXPORT_SCHEMAS[report],metadata,summary,details};
}
export class ReportExportService {
    constructor({cashFlow,accountBalanceReport,accountMovements,allocationReport,allocationMovements,cashOutSummary,now=()=>new Date(),timeoutMS}) {
        this.repositories={'cash-flow':cashFlow,'account-balances':accountBalanceReport,'account-movements':accountMovements,allocations:allocationReport,'allocation-movements':allocationMovements};
        if(Object.values(this.repositories).some(repo=>typeof repo?.readForExport!=='function'))throw new TypeError('Five bounded export readers required.');
        if(cashOutSummary!==undefined){if(typeof cashOutSummary?.readForExport!=='function')throw new TypeError('Bounded Cash Out Summary export reader required.');this.repositories['cash-out-summary']=cashOutSummary;}
        this.now=now;this.timeoutMS=timeoutMS;this.capacity=new ExportCapacity();
    }
    async prepare(report,query,{signal}={}) {
        const parsed=parseExportQuery(report,query),context=createExportContext({signal,timeoutMS:this.timeoutMS});
        try{
            if(typeof this.repositories[report]?.readForExport!=='function')throw new ReportExportError('VALIDATION_ERROR',400);
            const data=await this.repositories[report].readForExport(query,context);context.check();
            const generatedAt=this.now().toISOString();
            const records=exportRecords(report,data,generatedAt,context,query);
            const body=encodeReportCsv(records,context);context.check();
            const scope=report==='account-balances'?[parsed.filters.accountId??'all',parsed.filters.type??'all-types',parsed.filters.status??'all-statuses'].join('_'):
                report==='cash-out-summary'?[parsed.rootAllocationId??'all',parsed.accountId??'all-accounts'].join('_'):
                report==='allocations'?parsed.rootAllocationId??'all':report==='account-movements'?parsed.accountId:report==='allocation-movements'?parsed.allocationId:'';
            const filename=`zhr-finance-${report}${scope?'_'+scope:''}_${parsed.month??'current'}_${generatedAt.replace(/[-:.]/g,'')}.csv`;
            if(!/^[a-zA-Z0-9_.-]+$/.test(filename))throw new ReportExportError('EXPORT_DATA_INVALID',500);
            return{body,filename};
        }finally{context.dispose();}
    }
}
