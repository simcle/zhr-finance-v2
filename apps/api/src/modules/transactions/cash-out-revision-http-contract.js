import {ObjectId} from 'mongodb';
import {createHash} from 'node:crypto';
import {CashOutRevisionError,normalizeCashOutRevisionCommand} from './cash-out-revision-domain.js';
const keyPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
export function normalizeCashOutRevisionIntent({sourceId,operation,input,preview=false}) {
    const fields=['reason',...(operation==='CORRECT_CASH_OUT'?['correctedAmount']:[]),...(preview?[]:['idempotencyKey'])];
    if(!(sourceId instanceof ObjectId)||!input||Object.getPrototypeOf(input)!==Object.prototype||
        Reflect.ownKeys(input).some(key=>!fields.includes(key)||!Object.getOwnPropertyDescriptor(input,key).enumerable||
            !Object.hasOwn(Object.getOwnPropertyDescriptor(input,key),'value')))throw new CashOutRevisionError('VALIDATION_ERROR','Invalid Cash Out revision request');
    const command=normalizeCashOutRevisionCommand({operation,reason:input.reason,...(operation==='CORRECT_CASH_OUT'?{correctedAmount:input.correctedAmount}:{})});
    if(!preview&&(typeof input.idempotencyKey!=='string'||!keyPattern.test(input.idempotencyKey)))throw new CashOutRevisionError('VALIDATION_ERROR','Idempotency key must be UUID v4');
    return {...command,...(preview?{}:{idempotencyKey:input.idempotencyKey.toLowerCase()})};
}
export function cashOutRevisionIntentHash(sourceId,command) {
    return createHash('sha256').update(JSON.stringify({operation:command.operation,originalTransactionId:sourceId.toHexString(),
        ...(command.operation==='CORRECT_CASH_OUT'?{correctedAmount:command.correctedAmount}:{}),reason:command.reason})).digest('hex');
}
