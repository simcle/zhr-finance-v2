import assert from 'node:assert/strict';
import { summaryMemoryRepository, cloneSummaryFixture, summaryCutoff } from './cash-out-summary-fixture.js';
import { ReportExportService } from '../src/modules/reports/report-export-service.js';

export function summaryExportFixture(options = {}) {
    const f = summaryMemoryRepository(options); let active = false;
    f.session.startTransaction = opts => {
        assert.deepEqual(opts, { readPreference: 'primary', readConcern: { level: 'snapshot' }, maxCommitTimeMS: 5000 });
        assert.equal(active, false); active = true; f.state.snapshot = cloneSummaryFixture(f.state.fixture); f.calls.push({ operation: 'start' });
    };
    f.session.inTransaction = () => active;
    f.session.commitTransaction = async () => { active = false; f.calls.push({ operation: 'commit' }); };
    f.session.abortTransaction = async () => { active = false; f.calls.push({ operation: 'abort' }); };
    const unused = { readForExport() { throw Error('Unexpected report reader'); } };
    const service = new ReportExportService({ cashFlow: unused, accountBalanceReport: unused, accountMovements: unused,
        allocationReport: unused, allocationMovements: unused, cashOutSummary: f.repo, now: () => summaryCutoff, timeoutMS: options.timeoutMS });
    return { ...f, service };
}
