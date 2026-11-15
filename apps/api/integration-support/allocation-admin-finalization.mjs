const CODES = new Set(['ADMIN_OUTCOME_UNKNOWN','ADMIN_DATA_INVALID','ADMIN_REQUEST_CONFLICT','ERR_ASSERTION',
    'HIERARCHY_REVISION_CONFLICT','NODE_VERSION_CONFLICT','POLICY_VERSION_CONFLICT','ACTIVE_POLICY_CONFLICT']);
const PHASES = new Set(['scenario','finalization','transaction','commit','reconciliation']);
// Observe each untrusted property once; never coerce or serialize its value.
function readString(source, key) {
    try {
        const candidate = source?.[key];
        return typeof candidate === 'string' ? candidate : undefined;
    } catch { return undefined; }
}
// Read only explicitly approved diagnostics, never copy raw errors or causes.
export function safeFailure(error, category, context = {}) {
    let code = category;
    const candidate = readString(error, 'code');
    if (CODES.has(candidate)) code = candidate;
    const thrownKind = error === undefined ? 'undefined' : error === null ? 'null' : error === false ? 'false' : error === 0 ? 'zero' : error === '' ? 'empty-string' : typeof error;
    const result = Object.assign(new Error(category), { code, category, thrownKind });
    const phase = readString(context, 'phase');
    const scenario = readString(context, 'scenario');
    if (PHASES.has(phase)) result.phase = phase;
    if (scenario !== undefined && /^s(0[1-9]|1[0-9]|2[0-2])$/.test(scenario)) result.scenario = scenario;
    if (code === 'ERR_ASSERTION') result.assertionCategory = 'assertion';
    return result;
}
export async function finalizeScenario(outcome, finalize, context = {}) {
    if (!outcome || typeof outcome.failed !== 'boolean') throw new Error('EXPLICIT_SCENARIO_OUTCOME_REQUIRED');
    const scenario = readString(context, 'scenario');
    let secondary;
    try { await finalize(); } catch (error) { secondary = safeFailure(error, 'INTEGRATION_FINALIZATION_FAILED', { scenario, phase: 'finalization' }); }
    const primary = outcome.failed ? safeFailure(outcome.error, 'INTEGRATION_SCENARIO_FAILED', { scenario, phase: 'scenario' }) : undefined;
    if (primary && secondary) throw new AggregateError([primary, secondary], 'INTEGRATION_SCENARIO_AND_FINALIZATION_FAILED');
    if (primary || secondary) throw primary ?? secondary;
}
