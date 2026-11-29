export function accountBalanceFixture(query = {}, page = 1) {
    const all = Array.from({length:51},(_,i)=>({accountId:(i+1).toString(16).padStart(24,'0'),code:`ACCOUNT-${String(i+1).padStart(3,'0')}`,name:`Account ${i+1}`,type:['BANK','CASH','MARKETPLACE'][i%3],status:i%2?'INACTIVE':'ACTIVE',balance:i===0?0:1000}));
    const matched=all.filter(row=>(!query.type||row.type===query.type)&&(!query.status||row.status===query.status));
    const limit=query.limit??50,rows=matched.slice((page-1)*limit,page*limit),hasMore=matched.length>page*limit;
    return {snapshotAt:'2026-11-29T00:00:00.000Z',appliedFilters:{accountId:null,type:query.type||null,status:query.status||null},totalBalance:matched.reduce((sum,row)=>sum+row.balance,0),accountCount:matched.length,activeAccountCount:matched.filter(r=>r.status==='ACTIVE').length,inactiveAccountCount:matched.filter(r=>r.status==='INACTIVE').length,rows,pagination:{limit,hasMore,nextCursor:hasMore?'fixture_cursor_2':null}};
}
