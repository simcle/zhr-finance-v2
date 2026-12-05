import {USER_ROLE} from '@zhr-finance/contracts';
import {ReportExportError,releaseOnResponseCompletion} from './report-export-budget.js';
import {parseExportQuery} from './report-export-service.js';
import {CashFlowQueryError,CashFlowDataError} from './cash-flow-read-repository.js';
import {AccountBalanceQueryError,AccountBalanceDataError} from './account-balance-read-repository.js';
import {AccountMovementQueryError,AccountMovementDataError,AccountMovementNotFoundError} from './account-movement-read-repository.js';
import {AllocationReportQueryError,AllocationReportDataError,AllocationReportNotFoundError,AllocationReportLimitError} from './allocation-report-read-repository.js';
import {AllocationMovementQueryError,AllocationMovementDataError,AllocationMovementNotFoundError,AllocationMovementTargetError} from './allocation-movement-read-repository.js';
import {CashOutSummaryQueryError,CashOutSummaryDataError,CashOutSummaryNotFoundError,CashOutSummaryLimitError} from './cash-out-summary-domain.js';
const queries=[CashFlowQueryError,AccountBalanceQueryError,AccountMovementQueryError,AllocationReportQueryError,AllocationMovementQueryError,AllocationMovementTargetError,CashOutSummaryQueryError];
const missing=[AccountMovementNotFoundError,AllocationReportNotFoundError,AllocationMovementNotFoundError,CashOutSummaryNotFoundError];
const corrupt=[CashFlowDataError,AccountBalanceDataError,AccountMovementDataError,AllocationReportDataError,AllocationMovementDataError,CashOutSummaryDataError];
export function exportError(error){
    if(error instanceof ReportExportError){
        const statuses={VALIDATION_ERROR:400,EXPORT_DATA_INVALID:500,EXPORT_TOO_LARGE:503,EXPORT_TIMEOUT:503,EXPORT_CANCELLED:499,EXPORT_USER_BUSY:429,EXPORT_CAPACITY_BUSY:503};
        return Object.hasOwn(statuses,error.code)?{status:statuses[error.code],code:error.code}:{status:500,code:'INTERNAL_ERROR'};
    }
    if(error?.code==='REVISION_LIMIT_EXCEEDED')return{status:409,code:'REVISION_LIMIT_EXCEEDED'};
    if(queries.some(type=>error instanceof type))return{status:400,code:'VALIDATION_ERROR'};
    if(missing.some(type=>error instanceof type))return{status:404,code:'NOT_FOUND'};
    if(error instanceof AllocationReportLimitError||error instanceof CashOutSummaryLimitError)return{status:503,code:'EXPORT_TOO_LARGE'};
    return{status:500,code:corrupt.some(type=>error instanceof type)||error?.code==='REVISION_DATA_INVALID'?'EXPORT_DATA_INVALID':'INTERNAL_ERROR'};
}
const messages={VALIDATION_ERROR:'Invalid export filters. Select a valid report scope; movement exports require one LEAF or physical account.',NOT_FOUND:'Report target not found.',EXPORT_TOO_LARGE:'Report exceeds the supported export size; no file was produced.',EXPORT_TIMEOUT:'Report export exceeded its preparation time budget.',EXPORT_CANCELLED:'Report export was cancelled.',EXPORT_USER_BUSY:'An export is already active for this user.',EXPORT_CAPACITY_BUSY:'Export capacity is busy. Try again later.'};
export async function registerReportExportRoutes(app,{reportExports,guards,allowedOrigin}){
    for(const report of ['cash-flow','account-balances','account-movements','allocations','allocation-movements',...(reportExports.repositories?.['cash-out-summary']?['cash-out-summary']:[])]){
        app.get(`/${report}/export.csv`,{
            onRequest:async(_request,reply)=>{reply.header('Cache-Control','no-store');reply.header('X-Content-Type-Options','nosniff');},
            preHandler:[guards.requireAuth,guards.authorizeRoles(USER_ROLE.ADMIN,USER_ROLE.FINANCE),async(request,reply)=>{
                const origin=request.headers.origin,site=request.headers['sec-fetch-site'];
                if(origin!==undefined&&origin!==allowedOrigin||site!==undefined&&!['same-origin','same-site','none'].includes(site))return reply.code(403).send({error:{code:'FORBIDDEN',message:'Request origin is not allowed.',requestId:request.id}});
            }]
        },async(request,reply)=>{
            const controller=new AbortController();let release;
            const cancel=()=>controller.abort();
            const closed=()=>{if(!reply.raw.writableFinished)cancel();};
            request.raw.once('aborted',cancel);reply.raw.once('close',closed);
            try{
                parseExportQuery(report,request.query);
                release=reportExports.capacity.acquire(request.authUser._id.toHexString());
                const result=await reportExports.prepare(report,request.query,{signal:controller.signal});
                if(reply.raw.destroyed)return reply;
                await reply.header('Content-Type','text/csv; charset=utf-8').header('Content-Disposition',`attachment; filename="${result.filename}"`).send(result.body);
                return reply;
            }catch(error){
                if(reply.raw.destroyed)return reply;
                const {status,code}=exportError(error);
                if(code==='EXPORT_USER_BUSY'||code==='EXPORT_CAPACITY_BUSY')reply.header('Retry-After','1');
                await reply.code(status).send({error:{code,message:messages[code]??'Report export is unavailable.',requestId:request.id}});
                return reply;
            }finally{request.raw.removeListener('aborted',cancel);reply.raw.removeListener('close',closed);if(release)releaseOnResponseCompletion(reply.raw,release);}
        });
    }
}
