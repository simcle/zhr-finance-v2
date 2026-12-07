import {mapTransactionNumberError} from './transaction-number-http-contract.js';
import {ObjectId} from 'mongodb';
import {normalizeCashOutRevisionIntent} from './cash-out-revision-http-contract.js';
import {publicCashOutRevisionResponse} from './cash-out-revision-serialization.js';
export function cashOutRevisionHttpError(error){
    const numbering=mapTransactionNumberError(error,'CASH_OUT_REVISION_DATA_INVALID');
    if(numbering)return {status:numbering.statusCode,code:numbering.code,message:numbering.message};
    const code=error?.code;
    if(code==='VALIDATION_ERROR')return {status:400,code};
    if(code==='FORBIDDEN')return {status:403,code};
    if(code==='NOT_FOUND')return {status:404,code};
    if(code==='INSUFFICIENT_BALANCE')return {status:409,code};
    if(code==='IDEMPOTENCY_CONFLICT'||code==='REVISION_LIMIT_EXCEEDED')return {status:409,code};
    if(['INSUFFICIENT_PHYSICAL_BALANCE','INSUFFICIENT_ALLOCATION_BALANCE'].includes(code))return {status:409,code:'INSUFFICIENT_BALANCE',details:{outcome:code}};
    if(['CONFLICT','NOT_ELIGIBLE','ALREADY_COMPENSATED','BALANCE_OVERFLOW','COUNTER_OVERFLOW','ACCOUNT_UNAVAILABLE'].includes(code))return {status:409,code:'CONFLICT',details:{outcome:code}};
    if(code==='CASH_OUT_REVISION_DISABLED'||code==='REVISION_NOT_READY')return {status:503,code};
    if(code==='COMMIT_OUTCOME_UNKNOWN'||error?.hasErrorLabel?.('UnknownTransactionCommitResult'))return {status:503,code:'COMMIT_OUTCOME_UNKNOWN'};
    if(code==='DATA_INVALID'||code==='REVISION_DATA_INVALID')return {status:500,code:'CASH_OUT_REVISION_DATA_INVALID'};
    return {status:500,code:'INTERNAL_ERROR'};
}
export async function registerCashOutRevisionRoutes(app,{service,guards,allowedOrigin}){
    if(typeof service?.preview!=='function'||typeof service?.execute!=='function'||typeof guards?.requireAuth!=='function'||typeof guards?.authorizeRoles!=='function'||typeof allowedOrigin!=='string'||!allowedOrigin)throw Error('Cash Out revisions require authentication and an exact Origin');
    for(const [path,operation] of [['reversal','REVERSE_CASH_OUT'],['correction','CORRECT_CASH_OUT']])for(const preview of [true,false]){
        app.post(`/api/v1/transactions/:id/cash-out/${path}${preview?'/preview':''}`,{
            onRequest:async(_request,reply)=>{reply.header('Cache-Control','no-store');},
            preHandler:[guards.requireAuth,guards.authorizeRoles('ADMIN'),async(request,reply)=>{
                if(request.authUser?.status!=='ACTIVE'||request.headers.origin!==allowedOrigin)return reply.code(403).send({error:{code:'FORBIDDEN',message:'Request is not authorized.',requestId:request.id}});
            }]
        },async(request,reply)=>{
            try{
                if(typeof request.params.id!=='string'||!/^[a-f0-9]{24}$/i.test(request.params.id))return reply.code(400).send({error:{code:'VALIDATION_ERROR',message:'Invalid source transaction ID.',requestId:request.id}});
                const sourceId=new ObjectId(request.params.id);normalizeCashOutRevisionIntent({sourceId,operation,input:request.body,preview});
                const data=await service[preview?'preview':'execute']({principal:request.authUser,sourceId,operation,input:request.body});
                if(data?.operation!==operation||data?.originalTransactionId!==String(sourceId))throw Error('Mismatched Cash Out operation response');
                return {data:publicCashOutRevisionResponse(data,preview)};
            }catch(error){const mapped=cashOutRevisionHttpError(error);
                return reply.code(mapped.status).send({error:{code:mapped.code,message:mapped.message??(mapped.code==='COMMIT_OUTCOME_UNKNOWN'?'Posting outcome is uncertain. Retain the same operation key.':
                    mapped.status===400?'Invalid Cash Out revision request.':mapped.status===409?'Cash Out revision conflicts with current financial state.':'Cash Out revision is unavailable.'),
                    ...(mapped.details?{details:mapped.details}:{}),requestId:request.id}});
            }
        });
    }
}
