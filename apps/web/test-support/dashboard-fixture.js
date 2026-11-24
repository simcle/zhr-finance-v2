export const A='000000000000000000000001', G='000000000000000000000010', L='000000000000000000000011';
export function dashboard(month='2026-11') {
 const year=+month.slice(0,4),m=+month.slice(5);
 return {snapshotAt:'2026-11-20T01:00:00.000Z',month,periodStart:new Date(Date.UTC(year,m-1,1)-7*3600000).toISOString(),periodEndExclusive:new Date(Date.UTC(year,m,1)-7*3600000).toISOString(),timezone:'Asia/Jakarta',physicalTotal:100,allocationTotal:100,
 physicalAccounts:[{accountId:A,code:'BCA',name:'BCA',type:'BANK',status:'INACTIVE',balance:100}],
 allocationLeaves:[{allocationId:L,parentId:G,name:'Leaf',status:'INACTIVE',balance:100,path:[{id:G,name:'Group'},{id:L,name:'Leaf'}]}],
 allocationGroups:[{allocationId:G,parentId:null,name:'Group',status:'INACTIVE',balance:100,path:[{id:G,name:'Group'}]}],
 activity:[{type:'CASH_IN',count:1,amount:100},{type:'CASH_OUT',count:1,amount:30},{type:'BOOK_TRANSFER',count:1,amount:50},{type:'ALLOCATION_REALLOCATION',count:1,amount:20}],netExternalMovement:70,
 recentTransactions:[{id:'000000000000000000000099',transactionNo:'TX-99',type:'BOOK_TRANSFER',status:'POSTED',amount:50,postedAt:'2026-12-01T01:00:00.000Z'}]};
}
