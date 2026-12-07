import {mapTransactionNumberError} from './transaction-number-http-contract.js';
import {publicRevisionResponse} from './cash-in-revision-serialization.js';
import {ObjectId} from 'mongodb';
import {normalizeRevisionIntent} from './cash-in-revision-service.js';
export function revisionHttpError(error){
    const numbering=mapTransactionNumberError(error,'INTERNAL_ERROR');
    if(numbering)return {status:numbering.statusCode,code:numbering.code,message:numbering.message};
    const code=error?.code;
    if(code==='VALIDATION_ERROR')return {status:400,code};
    if(code==='FORBIDDEN')return {status:403,code};
    if(code==='NOT_FOUND')return {status:404,code};
    if(code==='IDEMPOTENCY_CONFLICT'||code==='INSUFFICIENT_BALANCE')return {status:409,code};
    if(['CONFLICT','NOT_ELIGIBLE','ALREADY_COMPENSATED','BALANCE_OVERFLOW','ACCOUNT_UNAVAILABLE'].includes(code))return {status:409,code:'CONFLICT'};
    if(code==='COMMIT_OUTCOME_UNKNOWN'||error?.hasErrorLabel?.('UnknownTransactionCommitResult'))return {status:503,code:'COMMIT_OUTCOME_UNKNOWN'};
    return {status:code==='REVISION_NOT_READY'?503:500,code:'INTERNAL_ERROR'};
}
export async function registerCashInRevisionRoutes(app,{service,guards,allowedOrigin}){
    if(typeof service?.preview!=='function'||typeof service?.execute!=='function'||typeof guards?.requireAuth!=='function'||typeof guards?.authorizeRoles!=='function'||typeof allowedOrigin!=='string'||!allowedOrigin)throw Error('Revision service and authenticated Origin guards required');
    for(const [path,operation] of [['reversal','REVERSE_CASH_IN'],['correction','CORRECT_CASH_IN']])for(const preview of [true,false]){
        app.post(`/api/v1/transactions/:id/${path}${preview?'/preview':''}`,{
            onRequest:async(_request,reply)=>{reply.header('Cache-Control','no-store');},
            preHandler:[guards.requireAuth,guards.authorizeRoles('ADMIN'),async(request,reply)=>{
                if(request.headers.origin!==allowedOrigin)return reply.code(403).send({error:{code:'FORBIDDEN',message:'Request origin is not allowed.'}});
            }]
        },async(request,reply)=>{
            try{
                if(typeof request.params.id!=='string'||!/^[a-f0-9]{24}$/i.test(request.params.id))return reply.code(400).send({error:{code:'VALIDATION_ERROR',message:'Invalid source transaction ID.'}});
                const sourceId=new ObjectId(request.params.id);
                normalizeRevisionIntent({sourceId,operation,input:request.body,preview});
                const data=await service[preview?'preview':'execute']({principal:request.authUser,sourceId,operation,input:request.body});
                return {data:publicRevisionResponse(data,preview)};
            }catch(error){const {status,code,message}=revisionHttpError(error);
                return reply.code(status).send({error:{code,message:message??(code==='COMMIT_OUTCOME_UNKNOWN'?'Posting outcome is uncertain. Retain the same operation key.':status===400?'Invalid Cash In revision request.':status===409?'Cash In revision conflicts with current financial state.':'Cash In revision is unavailable.')}});
            }
        });
    }
}
