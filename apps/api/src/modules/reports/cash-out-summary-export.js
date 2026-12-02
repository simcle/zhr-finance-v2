import { publicCashOutSummary } from './cash-out-summary-read-routes.js';
import { CSV_SCHEMA_VERSION } from './report-export-csv.js';

const column = (key, type = 'text', nullable = false) => ({ key, type, nullable });
export const CASH_OUT_SUMMARY_EXPORT_COLUMNS = Object.freeze([
    column('allocationId'), column('parentId', 'text', true), column('depth', 'integer'), column('nodeKind'), column('name'), column('status'),
    column('leafCashOutRupiah', 'integer', true), column('groupRollupCashOutRupiah', 'integer', true),
    column('uniqueTransactionCount', 'integer'), column('allocationEntryCount', 'integer'), column('shareOfFilteredTotalBps', 'integer', true)
]);
export function cashOutSummaryExportRecords(data, generatedAt, context, query) {
    context.check();
    const report = publicCashOutSummary(data, query);
    const text = (key, value) => ({ key, value, type: 'text', nullable: value === null });
    const integer = (key, value) => ({ key, value, type: 'integer' });
    const metadata = [text('schemaVersion', CSV_SCHEMA_VERSION), text('reportName', 'cash-out-summary'), text('exportGeneratedAt', generatedAt),
        text('timezone', report.timezone), text('currency', 'IDR')];
    for (const key of ['month', 'periodStart', 'periodEndExclusive', 'cutoffExclusive', 'snapshotAt', 'dateBasis', 'status', 'metadataBasis', 'hierarchyBasis']) metadata.push(text(key, report[key]));
    metadata.push(integer('hierarchyRevision', report.hierarchyRevision), text('appliedFilters.rootAllocationId', report.appliedFilters.rootAllocationId),
        text('appliedFilters.accountId', report.appliedFilters.accountId), text('scope.kind', report.scope.kind), text('scope.rootAllocationId', report.scope.rootAllocationId));
    const summary = ['totalCashOut', 'uniqueTransactionCount', 'allocationEntryCount'].map(key => integer('totals.' + key, report.totals[key]));
    // No aggregation or policy reconstruction here. GROUP columns are explicitly
    // non-additive rollups; only the LEAF money column reconciles to the total.
    const details = report.nodes.map(node => {
        context.check();
        return { allocationId: node.allocationId, parentId: node.parentId, depth: node.depth, nodeKind: node.nodeKind, name: node.name, status: node.status,
            leafCashOutRupiah: node.nodeKind === 'LEAF' ? node.totalCashOut : null,
            groupRollupCashOutRupiah: node.nodeKind === 'GROUP' ? node.totalCashOut : null,
            uniqueTransactionCount: node.uniqueTransactionCount, allocationEntryCount: node.allocationEntryCount, shareOfFilteredTotalBps: node.shareOfFilteredTotalBps };
    });
    return { columns: CASH_OUT_SUMMARY_EXPORT_COLUMNS, metadata, summary, details };
}
