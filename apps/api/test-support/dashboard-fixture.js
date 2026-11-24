import { ObjectId } from 'mongodb';
import { buildDashboard, parseDashboardQuery } from '../src/modules/dashboard/dashboard-read-repository.js';
export function dashboardFixture() {
    const a=new ObjectId('000000000000000000000001'),b=new ObjectId('000000000000000000000002');
    const root={_id:new ObjectId('000000000000000000000010'),name:'Group',nodeKind:'GROUP',status:'INACTIVE',parentId:null,children:[]};
    const leaf={_id:new ObjectId('000000000000000000000011'),name:'Leaf',nodeKind:'LEAF',status:'INACTIVE',parentId:root._id,children:[]};root.children=[leaf];
    const transactions=['CASH_IN','CASH_OUT','BOOK_TRANSFER','ALLOCATION_REALLOCATION'].map((type,i)=>({_id:new ObjectId((100+i).toString(16).padStart(24,'0')),transactionNo:`TX-${i}`,type,status:'POSTED',amount:[100,30,50,20][i],postedAt:new Date('2026-11-10T01:00:00.000Z'),secret:'PRIVATE'}));
    return {accounts:[{_id:a,code:'BCA',name:'BCA',type:'BANK',status:'ACTIVE'},{_id:b,code:'BRI',name:'BRI',type:'BANK',status:'INACTIVE'}],physicalGuards:[{accountId:a,balance:70,version:2},{accountId:b,balance:30,version:1}],hierarchy:[root],allocationGuards:[{allocationId:leaf._id,balance:100,sequence:1}],transactions,period:parseDashboardQuery({month:'2026-11'}),snapshotAt:'2026-11-20T01:00:00.000Z'};
}
export const dashboardDto = () => buildDashboard(dashboardFixture());
