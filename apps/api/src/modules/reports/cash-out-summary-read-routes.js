import { publicCashOutSummaryMetrics, CASH_OUT_SUMMARY_REVISION_FIELDS } from './cash-out-reporting-read.js';
import { ObjectId } from 'mongodb';
import { isDeepStrictEqual } from 'node:util';
import { USER_ROLE } from '@zhr-finance/contracts';
import { registerCashOutTransactionsRoutes } from './cash-out-summary-transactions-routes.js';
import {
    CASH_OUT_SUMMARY_LIMITS, CashOutSummaryQueryError, CashOutSummaryDataError,
    CashOutSummaryNotFoundError, CashOutSummaryLimitError, parseCashOutSummaryQuery,
    summaryHierarchy, summarySelection, summaryAccount, summaryUint, summaryInvalid, summaryShare
} from './cash-out-summary-domain.js';

const TOP_FIELDS = ['month', 'timezone', 'dateBasis', 'status', 'periodStart', 'periodEndExclusive',
    'cutoffExclusive', 'snapshotAt', 'metadataBasis', 'hierarchyBasis', 'hierarchyRevision',
    'appliedFilters', 'scope', 'paymentAccount', 'totals', 'nodes', 'chartNodeIds'];
const NODE_FIELDS = ['allocationId', 'parentId', 'name', 'nodeKind', 'status', 'depth',
    'totalCashOut', 'uniqueTransactionCount', 'allocationEntryCount', 'shareOfFilteredTotalBps'];
const METRIC_FIELDS = ['totalCashOut', 'uniqueTransactionCount', 'allocationEntryCount'];
function exact(object, fields) {
    if (!object || typeof object !== 'object' || Array.isArray(object) || Reflect.ownKeys(object).length !== fields.length ||
        fields.some(key => !Object.hasOwn(object, key))) summaryInvalid();
}
function id(value) {
    if (typeof value !== 'string' || !/^[a-f0-9]{24}$/.test(value)) summaryInvalid();
    return value;
}
function timestamp(value) {
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) summaryInvalid();
    return value;
}
function metric(value) {
    if (METRIC_FIELDS.some(key => !summaryUint(value[key])) || value.uniqueTransactionCount !== value.allocationEntryCount ||
        (value.totalCashOut === 0) !== (value.uniqueTransactionCount === 0) || value.uniqueTransactionCount > value.totalCashOut) summaryInvalid();
    return {...Object.fromEntries(METRIC_FIELDS.map(key => [key, value[key]])),...publicCashOutSummaryMetrics(value)};
}
function same(a, b) { if (!isDeepStrictEqual(a, b)) summaryInvalid(); }

// Defense in depth for injected readers as well as the real repository. The
// documented DTO is exact; neither private data nor inconsistent rollups escape.
export function publicCashOutSummary(report, query) {
    try {
        exact(report, TOP_FIELDS);
        const parsed = parseCashOutSummaryQuery(query);
        if (report.month !== parsed.month || report.timezone !== parsed.timezone || report.dateBasis !== 'postedAt' ||
            report.status !== 'POSTED' || report.periodStart !== parsed.periodStart.toISOString() ||
            report.periodEndExclusive !== parsed.periodEndExclusive.toISOString() || report.metadataBasis !== 'current' ||
            report.hierarchyBasis !== 'current' || !summaryUint(report.hierarchyRevision)) summaryInvalid();
        const cutoffExclusive = timestamp(report.cutoffExclusive), snapshotAt = timestamp(report.snapshotAt);
        exact(report.appliedFilters, ['rootAllocationId', 'accountId']);
        same(report.appliedFilters, { rootAllocationId: parsed.rootAllocationId, accountId: parsed.accountId });
        exact(report.scope, ['kind', 'rootAllocationId', 'ancestorPath']);
        if (report.scope.kind !== (parsed.rootAllocationId === null ? 'ALL' : 'SUBTREE') || report.scope.rootAllocationId !== parsed.rootAllocationId ||
            !Array.isArray(report.scope.ancestorPath) || !Array.isArray(report.nodes) || !Array.isArray(report.chartNodeIds) ||
            report.nodes.length + report.scope.ancestorPath.length > CASH_OUT_SUMMARY_LIMITS.nodes) summaryInvalid();
        const ancestors = report.scope.ancestorPath.map((node, i) => {
            exact(node, ['allocationId', 'name', 'nodeKind', 'status']);
            if (node.nodeKind !== 'GROUP') summaryInvalid();
            return { _id: new ObjectId(id(node.allocationId)), parentId: i ? new ObjectId(id(report.scope.ancestorPath[i - 1].allocationId)) : null,
                name: node.name, nodeKind: node.nodeKind, status: node.status };
        });
        if (parsed.rootAllocationId === null && ancestors.length) summaryInvalid();
        exact(report.totals, [...METRIC_FIELDS,...CASH_OUT_SUMMARY_REVISION_FIELDS.filter(key=>Object.hasOwn(report.totals,key))]);
        const totals = metric(report.totals), total = BigInt(totals.totalCashOut);
        const publicNodes = report.nodes.map(node => {
            exact(node, [...NODE_FIELDS,...CASH_OUT_SUMMARY_REVISION_FIELDS.filter(key=>Object.hasOwn(node,key))]); const m = metric(node);
            if (!summaryUint(node.depth) || node.shareOfFilteredTotalBps !== summaryShare(BigInt(m.totalCashOut), total)) summaryInvalid();
            return { allocationId: id(node.allocationId), parentId: node.parentId === null ? null : id(node.parentId),
                name: node.name, nodeKind: node.nodeKind, status: node.status, depth: node.depth, ...m,
                shareOfFilteredTotalBps: node.shareOfFilteredTotalBps };
        });
        const raw = publicNodes.map(n => ({ _id: new ObjectId(n.allocationId), parentId: n.parentId === null ? null : new ObjectId(n.parentId),
            name: n.name, nodeKind: n.nodeKind, status: n.status }));
        const tree = summaryHierarchy([...ancestors, ...raw], { revision: report.hierarchyRevision, fenceVersion: 0 });
        const selection = summarySelection(tree, parsed.rootAllocationId);
        same(selection.nodes.map(n => n.allocationId), publicNodes.map(n => n.allocationId));
        same(selection.ancestorPath, report.scope.ancestorPath);
        const metrics = new Map(publicNodes.map(n => [n.allocationId, n]));
        for (const node of selection.nodes) {
            const value = metrics.get(node.allocationId);
            if (value.depth !== node.depth - (selection.selected?.depth ?? 0)) summaryInvalid();
            if (node.nodeKind === 'GROUP') for (const key of METRIC_FIELDS) {
                if (BigInt(value[key]) !== node.children.reduce((n, c) => n + BigInt(metrics.get(c.allocationId)[key]), 0n)) summaryInvalid();
            }
        }
        for (const key of METRIC_FIELDS) {
            if (BigInt(totals[key]) !== selection.roots.reduce((n, r) => n + BigInt(metrics.get(r.allocationId)[key]), 0n)) summaryInvalid();
        }
        for(const key of ['ordinaryCashOut','replacementDebits','grossCashOut','reversalCredits'])for(const field of ['amount','count']){
            for(const node of selection.nodes)if(node.nodeKind==='GROUP'&&BigInt(metrics.get(node.allocationId)[key][field])!==node.children.reduce((sum,c)=>sum+BigInt(metrics.get(c.allocationId)[key][field]),0n))summaryInvalid();
            if(BigInt(totals[key][field])!==selection.roots.reduce((sum,r)=>sum+BigInt(metrics.get(r.allocationId)[key][field]),0n))summaryInvalid();
        }
        const frontier = selection.selected ? selection.selected.nodeKind === 'LEAF' ? [selection.selected] : selection.selected.children : tree.roots;
        const chartNodeIds = frontier.filter(n => metrics.get(n.allocationId).totalCashOut > 0).map(n => n.allocationId);
        same(chartNodeIds, report.chartNodeIds);
        let paymentAccount = null;
        if (parsed.accountId !== null) {
            exact(report.paymentAccount, ['accountId', 'code', 'name', 'type', 'status']);
            paymentAccount = summaryAccount({ ...report.paymentAccount, _id: new ObjectId(id(report.paymentAccount.accountId)) });
            if (paymentAccount.accountId !== parsed.accountId) summaryInvalid();
        } else if (report.paymentAccount !== null) summaryInvalid();
        const result = {
            month: parsed.month, timezone: parsed.timezone, dateBasis: 'postedAt', status: 'POSTED',
            periodStart: report.periodStart, periodEndExclusive: report.periodEndExclusive, cutoffExclusive, snapshotAt,
            metadataBasis: 'current', hierarchyBasis: 'current', hierarchyRevision: tree.revision,
            appliedFilters: { rootAllocationId: parsed.rootAllocationId, accountId: parsed.accountId },
            scope: { kind: report.scope.kind, rootAllocationId: parsed.rootAllocationId, ancestorPath: selection.ancestorPath },
            paymentAccount, totals, nodes: publicNodes, chartNodeIds
        };
        if (Buffer.byteLength(JSON.stringify(result), 'utf8') > CASH_OUT_SUMMARY_LIMITS.outputBytes) throw new CashOutSummaryLimitError();
        return result;
    } catch (error) {
        if (error instanceof CashOutSummaryLimitError) throw error;
        summaryInvalid();
    }
}

export async function registerCashOutSummaryReadRoutes(app, { cashOutSummary, guards }) {
    if (typeof cashOutSummary.readTransactions === 'function') await registerCashOutTransactionsRoutes(app, { cashOutSummary, guards });
    app.get('/cash-out-summary', {
        onRequest: async (_request, reply) => { reply.header('Cache-Control', 'no-store'); },
        preHandler: [guards.requireAuth, guards.authorizeRoles(USER_ROLE.ADMIN, USER_ROLE.FINANCE)]
    }, async (request, reply) => {
        try {
            parseCashOutSummaryQuery(request.query);
            return publicCashOutSummary(await cashOutSummary.read(request.query), request.query);
        } catch (error) {
            if(error?.code==='REVISION_LIMIT_EXCEEDED')return reply.code(409).send({error:{code:'REVISION_LIMIT_EXCEEDED',message:'Revision read resource limit exceeded.',requestId:request.id}});
            const invalid = error instanceof CashOutSummaryQueryError, missing = error instanceof CashOutSummaryNotFoundError;
            const large = error instanceof CashOutSummaryLimitError, corrupt = error instanceof CashOutSummaryDataError || error?.code==='REVISION_DATA_INVALID';
            return reply.code(invalid ? 400 : missing ? 404 : large ? 503 : 500).send({ error: {
                code: invalid ? 'VALIDATION_ERROR' : missing ? 'NOT_FOUND' : large ? 'CASH_OUT_SUMMARY_TOO_LARGE' : corrupt ? 'CASH_OUT_SUMMARY_DATA_INVALID' : 'INTERNAL_ERROR',
                message: invalid ? error.message : missing ? 'Report target not found.' : large ? 'Cash Out Summary exceeds the supported read scope; no partial report was produced.' : 'Cash Out Summary is unavailable.',
                requestId: request.id
            } });
        }
    });
}
