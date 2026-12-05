import { publicCashOutReporting, publicCashInReporting, publicMovementRevisionFields } from './transaction-reporting-read.js';
import { USER_ROLE, ALLOCATION_STATUS } from '@zhr-finance/contracts';
import {
    parseAllocationMovementQuery,
    AllocationMovementQueryError,
    AllocationMovementDataError,
    AllocationMovementNotFoundError,
    AllocationMovementTargetError
} from './allocation-movement-read-repository.js';

// Construct every nested public object explicitly; never serialize MongoDB records.
export function publicAllocationMovementReport(report) {
    const bad = () => { throw new AllocationMovementDataError(); };
    const text = value => typeof value === 'string' && value.trim() ? value : bad();
    const id = value => typeof value === 'string' && /^[a-f0-9]{24}$/.test(value) ? value : bad();
    const integer = value => Number.isSafeInteger(value) ? value : bad();
    const uint = value => integer(value) >= 0 ? value : bad();
    const positive = value => uint(value) > 0 ? value : bad();
    const date = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value ? value : bad();
    const metric = value => ({ amount:uint(value.amount),count:uint(value.count) });
    let period;
    try { period = parseAllocationMovementQuery({ allocationId:report.allocation.allocationId,month:report.month }); } catch { bad(); }
    if (report.timezone !== period.timezone || report.periodStart !== period.periodStart.toISOString() || report.periodEndExclusive !== period.periodEndExclusive.toISOString() || report.metadataBasis !== 'current' || report.dateBasis !== 'postedAt' || report.status !== 'POSTED' || report.allocation.nodeKind !== 'LEAF' || !Object.values(ALLOCATION_STATUS).includes(report.allocation.status)) bad();
    const cutoffExclusive = date(report.cutoffExclusive),snapshotAt = date(report.snapshotAt);
    const totals = {
        ...publicCashInReporting(report.totals,report.totals.cashIn),...publicCashOutReporting(report.totals,report.totals.cashOut), cashIn:metric(report.totals.cashIn),cashOut:metric(report.totals.cashOut),
        reallocationIn:metric(report.totals.reallocationIn),reallocationOut:metric(report.totals.reallocationOut),
        netExternalAllocation:integer(report.totals.netExternalAllocation),netAllocationMovement:integer(report.totals.netAllocationMovement),
        movementCount:uint(report.totals.movementCount),transactionCount:uint(report.totals.transactionCount)
    };
    if (BigInt(totals.netExternalAllocation) !== BigInt(totals.netCashIn)-BigInt(totals.netCashOut) || BigInt(totals.netAllocationMovement) !== BigInt(totals.netExternalAllocation)+BigInt(totals.reallocationIn.amount)-BigInt(totals.reallocationOut.amount) || BigInt(totals.movementCount) !== ['cashIn','cashOut','reallocationIn','reallocationOut','reversalDebits','reversalCredits'].reduce((sum,key) => sum+BigInt(totals[key].count),0n) || totals.transactionCount !== totals.movementCount) bad();
    const pagination = report.pagination;
    if (!Array.isArray(report.rows) || !Number.isInteger(pagination.limit) || pagination.limit < 1 || pagination.limit > 100 || report.rows.length > pagination.limit || typeof pagination.hasMore !== 'boolean' || (pagination.hasMore ? typeof pagination.nextCursor !== 'string' || report.rows.length !== pagination.limit : pagination.nextCursor !== null)) bad();
    let previous = null;
    const rows = report.rows.map(row => {
        if (!['CASH_IN','CASH_OUT','ALLOCATION_REALLOCATION','CASH_IN_REVERSAL','CASH_OUT_REVERSAL'].includes(row.type) || !['IN','OUT'].includes(row.direction) || ['CASH_IN','CASH_OUT_REVERSAL'].includes(row.type) && row.direction !== 'IN' || ['CASH_OUT','CASH_IN_REVERSAL'].includes(row.type) && row.direction !== 'OUT') bad();
        const result = {
            ...publicMovementRevisionFields(row), transactionId:id(row.transactionId),transactionNo:text(row.transactionNo),type:row.type,postedAt:date(row.postedAt),direction:row.direction,
            amount:positive(row.amount),sequence:positive(row.sequence),balanceBefore:uint(row.balanceBefore),balanceAfter:uint(row.balanceAfter),
            counterpartyAllocationId:row.counterpartyAllocationId === null ? null : id(row.counterpartyAllocationId)
        };
        if ((result.type === 'ALLOCATION_REALLOCATION') !== (result.counterpartyAllocationId !== null) || result.counterpartyAllocationId === period.allocationId || result.postedAt < report.periodStart || result.postedAt >= report.periodEndExclusive || result.postedAt >= cutoffExclusive || BigInt(result.balanceBefore)+(result.direction === 'IN' ? 1n : -1n)*BigInt(result.amount) !== BigInt(result.balanceAfter) || result.sequence === 1 && result.balanceBefore !== 0) bad();
        if (previous && (result.postedAt > previous.postedAt || result.postedAt === previous.postedAt && result.transactionId >= previous.transactionId)) bad();
        previous = result;
        return result;
    });
    if (pagination.hasMore) {
        let after;
        try { after = parseAllocationMovementQuery({ allocationId:period.allocationId,month:period.month,cursor:pagination.nextCursor }).after; } catch { bad(); }
        if (after.id !== previous.transactionId || after.postedAt !== previous.postedAt) bad();
    }
    return {
        allocation:{ allocationId:id(report.allocation.allocationId),parentId:id(report.allocation.parentId),name:text(report.allocation.name),nodeKind:'LEAF',status:report.allocation.status },
        metadataBasis:'current',month:report.month,timezone:report.timezone,periodStart:report.periodStart,periodEndExclusive:report.periodEndExclusive,
        cutoffExclusive,snapshotAt,dateBasis:'postedAt',status:'POSTED',totals,rows,
        pagination:{ limit:pagination.limit,hasMore:pagination.hasMore,nextCursor:pagination.nextCursor }
    };
}

export async function registerAllocationMovementReadRoutes(app,{allocationMovements,guards}) {
    app.get('/allocation-movements',{
        onRequest:async (_request,reply) => { reply.header('Cache-Control','no-store'); },
        preHandler:[guards.requireAuth,guards.authorizeRoles(USER_ROLE.ADMIN,USER_ROLE.FINANCE)]
    },async (request,reply) => {
        try {
            parseAllocationMovementQuery(request.query);
            return publicAllocationMovementReport(await allocationMovements.read(request.query));
        } catch (error) {
            if(error?.code==='REVISION_LIMIT_EXCEEDED')return reply.code(409).send({error:{code:'REVISION_LIMIT_EXCEEDED',message:'Revision read resource limit exceeded.',requestId:request.id}});
            const target = error instanceof AllocationMovementTargetError;
            const validation = error instanceof AllocationMovementQueryError || target;
            const missing = error instanceof AllocationMovementNotFoundError;
            return reply.code(validation ? 400 : missing ? 404 : 500).send({ error:{
                code:validation ? 'VALIDATION_ERROR' : missing ? 'NOT_FOUND' : error instanceof AllocationMovementDataError || error?.code==='REVISION_DATA_INVALID' ? 'ALLOCATION_MOVEMENT_DATA_INVALID' : 'INTERNAL_ERROR',
                message:target ? 'Select one Allocation LEAF; GROUP movement reports are not supported.' : validation ? error.message : missing ? 'Allocation LEAF not found.' : 'Allocation movement report is unavailable.',
                requestId:request.id
            } });
        }
    });
}
