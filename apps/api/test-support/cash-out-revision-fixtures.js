import { ObjectId } from 'mongodb';
export const cashOutReadId=n=>new ObjectId(n.toString(16).padStart(24,'0'));
export function cashOutReadFixture({corrections=1,terminalReversal=false,amount=100,replacementAmount=90}={}){
    const id=cashOutReadId,accountId=id(400),allocationId=id(800),postedBy=id(500);
    const original={_id:id(10000),transactionNo:'CO-ORIGINAL',type:'CASH_OUT',status:'POSTED',accountId,allocationId,postedBy,amount,
        description:'Persisted expense',transactionAt:new Date('2026-12-10T00:00:00Z'),postedAt:new Date('2026-12-10T01:00:00Z')};
    const records=[original],physical=[],allocations=[];let balance=1000000,sequence=2,source=original;
    const append=row=>{const direction=row.type==='CASH_OUT'?'OUT':'IN',before=balance;balance+=direction==='IN'?row.amount:-row.amount;
        const entry={transactionId:row._id,entryNo:1,direction,amount:row.amount,sequence:sequence++,balanceBefore:before,balanceAfter:balance};
        physical.push({...entry,_id:id(20000+physical.length),accountId});
        allocations.push({...entry,_id:id(30000+allocations.length),allocationId,transactionType:row.type});};
    append(original);
    for(let i=0;i<corrections+(terminalReversal?1:0);i++){
        const correcting=i<corrections,at=new Date(Date.UTC(2027,0,10,3,i));
        const reversal={_id:id(10001+i*2),transactionNo:'COR-'+i,type:'CASH_OUT_REVERSAL',status:'POSTED',accountId,allocationId,postedBy,
            amount:source.amount,postedAt:at,transactionAt:at,reversesTransactionId:source._id,
            operation:correcting?'CORRECT_CASH_OUT':'REVERSE_CASH_OUT',reason:'Correct persisted expense'};
        const replacement=correcting?{...original,_id:id(10002+i*2),transactionNo:'CO-REPLACEMENT-'+i,
            amount:replacementAmount+i,postedAt:at,correctionTransactionId:reversal._id}:null;
        if(replacement)reversal.replacementTransactionId=replacement._id;
        records.push(reversal);append(reversal);
        if(replacement){records.push(replacement);append(replacement);source=replacement;}
    }
    return {records,physical,allocations,policies:[],original,reversal:records.find(row=>row.type==='CASH_OUT_REVERSAL'),replacement:records[2],latest:source};
}
