import { ObjectId, Decimal128 } from 'mongodb';
export const revisionId=value=>new ObjectId(value.toString(16).padStart(24,'0'));
export function cashInRevisionFixture({correction=true,amount=100000000,replacementAmount=90000000}={}){
    const accountId=revisionId(4),postedBy=revisionId(5),policyId=revisionId(6),root=revisionId(7);
    const policy={_id:policyId,version:1,name:'Original historical policy',entries:[
        {allocationId:root,parentId:null,nodeKind:'GROUP',name:'Historical group',basisPoints:10000},
        {allocationId:revisionId(8),parentId:root,nodeKind:'LEAF',name:'Historical first',basisPoints:6000},
        {allocationId:revisionId(9),parentId:root,nodeKind:'LEAF',name:'Historical second',basisPoints:4000}]};
    const original={_id:revisionId(1),transactionNo:'CI-ORIGINAL',type:'CASH_IN',status:'POSTED',amount,accountId,origin:'MANUAL',
        transactionAt:new Date('2026-12-10T01:00:00.000Z'),postedAt:new Date('2026-12-10T02:00:00.000Z'),postedBy,policyId,policyVersion:1,description:'Original receipt'};
    const reversal={...original,_id:revisionId(2),transactionNo:'CIR-ADJUSTMENT',type:'CASH_IN_REVERSAL',
        transactionAt:new Date('2027-01-10T03:00:00.000Z'),postedAt:new Date('2027-01-10T03:00:00.000Z'),
        reversesTransactionId:original._id,operation:correction?'CORRECT_CASH_IN':'REVERSE_CASH_IN',reason:'Amount corrected'};
    delete reversal.description;
    const replacement=correction?{...original,_id:revisionId(3),transactionNo:'CI-REPLACEMENT',amount:replacementAmount,
        postedAt:new Date(reversal.postedAt),correctionTransactionId:reversal._id}:null;
    if(replacement)reversal.replacementTransactionId=replacement._id;
    const physical=[],allocations=[];
    const append=(row,direction,sequence,before)=>{
        physical.push({_id:revisionId(100+physical.length),transactionId:row._id,accountId,entryNo:1,direction,sequence,
            amount:row.amount,balanceBefore:before,balanceAfter:before+(direction==='IN'?row.amount:-row.amount),createdAt:row.postedAt});
        for(const [index,bps] of [6000,4000].entries()){
            const factor=BigInt(bps),part=Number(BigInt(row.amount)*factor/10000n),balance=Number(BigInt(before)*factor/10000n);
            allocations.push({_id:revisionId(200+allocations.length),transactionId:row._id,transactionType:row.type,allocationId:revisionId(8+index),
                entryNo:index+1,direction,sequence,amount:part,balanceBefore:balance,balanceAfter:balance+(direction==='IN'?part:-part),createdAt:row.postedAt});
        }
    };
    append(original,'IN',1,0);
    if(replacement){append(replacement,'IN',3,amount);append(reversal,'OUT',4,amount+replacementAmount);}
    else append(reversal,'OUT',2,amount);
    return {original,reversal,replacement,records:[original,reversal,...(replacement?[replacement]:[])],policies:[policy],physical,allocations};
}
export function revisionMockDatabase(fixture){
    const calls=[];
    const data={financial_transactions:fixture.records,allocation_policy_versions:fixture.policies,
        physical_account_ledgers:fixture.physical,allocation_ledgers:fixture.allocations,allocation_balances:[]};
    const same=(a,b)=>a instanceof ObjectId&&b instanceof ObjectId?a.equals(b):a===b;
    const matches=(row,query)=>Object.entries(query).every(([key,value])=>{
        if(key==='$or')return value.some(part=>matches(row,part));
        if(value&&typeof value==='object'&&!(value instanceof ObjectId)&&!(value instanceof Date)){
            return Object.entries(value).every(([operator,target])=>operator==='$in'?target.some(v=>same(row[key],v)):
                operator==='$exists'?Object.hasOwn(row,key)===target:operator==='$gte'?row[key]>=target:operator==='$lt'?row[key]<target:false);
        }
        return same(row[key],value);
    });
    const database={collection(name){if(!data[name])throw new Error('Unexpected collection '+name);
        return {aggregate(pipeline,options){
            calls.push({name,pipeline,options});if(name!=='financial_transactions')throw new Error('Unexpected aggregation');
            const grouped=new Map();for(const row of data[name].filter(row=>matches(row,pipeline[0].$match))){
                const date=new Date(row.postedAt.getTime()+7*3600000).toISOString().slice(0,10),type=row.correctionTransactionId?'CASH_IN_REPLACEMENT':row.type,key=date+':'+type;
                const bucket=grouped.get(key)??{_id:{date,type},amount:0n,count:0n,invalid:0};bucket.amount+=BigInt(row.amount);bucket.count++;grouped.set(key,bucket);
            }
            return {async toArray(){return [...grouped.values()].map(row=>({...row,amount:Decimal128.fromString(String(row.amount)),count:Decimal128.fromString(String(row.count))}));}};
        },async findOne(query,options){calls.push({name,query,options});return data[name].find(row=>matches(row,query))??null;},find(query,options){calls.push({name,query,options});let limit=Infinity;
            let skip=0,sort=null;
            const rows=()=>{let result=data[name].filter(row=>matches(row,query));
                if(sort)result=result.toSorted((a,b)=>{for(const [key,direction] of Object.entries(sort)){
                    const left=a[key] instanceof ObjectId?String(a[key]):a[key],right=b[key] instanceof ObjectId?String(b[key]):b[key];
                    if(left<right)return -direction;if(left>right)return direction;}return 0;});
                return result.slice(skip,skip+limit);};
            return {limit(value){limit=value;return this;},skip(value){skip=value;return this;},sort(value){sort=value;return this;},async toArray(){return rows();},async *[Symbol.asyncIterator](){for(const row of rows())yield row;},async close(){}};
        }};
    }};
    return {database,calls};
}
export function extendRevisionFixture(f,{correction=true,replacementAmount=80000000}={}){
    const source=f.replacement;
    if(!source)throw new Error('A replacement source is required');
    const count=f.records.length,at=new Date('2027-02-10T03:00:00.000Z');
    const reversal={...f.reversal,_id:revisionId(10+count),transactionNo:'CIR-NEXT-'+count,amount:source.amount,
        reversesTransactionId:source._id,operation:correction?'CORRECT_CASH_IN':'REVERSE_CASH_IN',transactionAt:at,postedAt:at};
    delete reversal.replacementTransactionId;
    const child=correction?{...source,_id:revisionId(11+count),transactionNo:'CI-NEXT-'+count,amount:replacementAmount,
        correctionTransactionId:reversal._id,postedAt:at}:null;
    if(child)reversal.replacementTransactionId=child._id;
    for(const [rows,owner] of [[f.physical,'accountId'],[f.allocations,'allocationId']]){
        const latest=rows.filter(row=>row.transactionId.equals(f.reversal._id));
        for(const previous of latest){
            const original=rows.find(row=>row.transactionId.equals(source._id)&&row[owner].equals(previous[owner]));
            let balance=previous.balanceAfter,sequence=previous.sequence;
            if(child){const amount=owner==='accountId'?replacementAmount:Number(BigInt(replacementAmount)*BigInt(previous.entryNo===1?6000:4000)/10000n);
                rows.push({...previous,_id:revisionId(10000+rows.length),transactionId:child._id,...(owner==='allocationId'?{transactionType:'CASH_IN'}:{}),
                    direction:'IN',amount,sequence:++sequence,balanceBefore:balance,balanceAfter:balance+amount});balance+=amount;}
            rows.push({...previous,_id:revisionId(20000+rows.length),transactionId:reversal._id,...(owner==='allocationId'?{transactionType:'CASH_IN_REVERSAL'}:{}),
                direction:'OUT',amount:original.amount,sequence:++sequence,balanceBefore:balance,balanceAfter:balance-original.amount});
        }
    }
    f.records.push(reversal,...(child?[child]:[]));
    return {reversal,replacement:child};
}
