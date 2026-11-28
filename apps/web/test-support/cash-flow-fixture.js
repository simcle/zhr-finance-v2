export function cashFlowFixture(month='2026-11',empty=false){
 const year=+month.slice(0,4),m=+month.slice(5),start=Date.UTC(year,m-1,1)-7*3600000,end=Date.UTC(year,m,1)-7*3600000;
 const metric=(amount=0,count=0)=>({amount,count});
 const daily=Array.from({length:(end-start)/86400000},(_,i)=>({date:new Date(start+i*86400000+7*3600000).toISOString().slice(0,10),cashIn:metric(),cashOut:metric(),netExternalMovement:0}));
 if(!empty)Object.assign(daily[0],{cashIn:metric(100000,1),cashOut:metric(30000,1),netExternalMovement:70000});
 return {month,timezone:'Asia/Jakarta',periodStart:new Date(start).toISOString(),periodEndExclusive:new Date(end).toISOString(),cutoffExclusive:'2026-12-15T00:00:00.000Z',dateBasis:'postedAt',status:'POSTED',totals:{cashIn:metric(empty?0:100000,empty?0:1),cashOut:metric(empty?0:30000,empty?0:1),bookTransfer:metric(empty?0:5000,empty?0:1),allocationReallocation:metric(empty?0:2000,empty?0:1),netExternalMovement:empty?0:70000,transactionCount:empty?0:4},daily};
}
