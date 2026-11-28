// Explicit synthetic MongoDB integration. Never discovered by default source tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { MongoClient, Double, Decimal128, ObjectId } from 'mongodb';
import { verifyDeployment } from '../integration-support/allocation-admin-isolation.mjs';
import { CashFlowReadRepository, CashFlowDataError, parseCashFlowQuery, cashFlowPipeline } from '../src/modules/reports/cash-flow-read-repository.js';
import { createApp } from '../src/app.js';
const root = path.resolve(import.meta.dirname, '../../../infra/m033b/.local');
const name = process.env.ZHR_REPORTING_TEST_DATABASE;
const approved = process.env.NODE_ENV === 'test' && process.env.ZHR_REPORTING_WRITE_APPROVAL === name && /^zhr_p6a_cash_flow_test_[a-f0-9]{32}$/.test(name ?? '');
if (!approved) throw new Error('Explicit isolated Reporting database approval required');
const evidence = path.join(root, name), results = [];
const now = () => new Date('2027-03-01T00:00:00.000Z');
let explainSummary;
test('Real MongoDB synthetic Cash Flow integration', async t => {
 let client, ownedCollection, initialized = false;
 try {
  const config = JSON.parse(await fs.readFile(path.join(root, 'existing-integration-c8bae372-0a3f-42bc-b24d-3a814d99f7a1.json'), 'utf8'));
  for (const filename of ['test-password', 'existing-integration-c8bae372-0a3f-42bc-b24d-3a814d99f7a1.json']) {
   const stat = await fs.lstat(path.join(root, filename));
   assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.uid === process.getuid() && (stat.mode & 0o777) === 0o600);
  }
  assert.deepEqual(config.deployment.hosts, ['127.0.0.1:27019']); assert.equal(config.username, 'zhr_m033b_test_runner');
  const password = (await fs.readFile(path.join(root, 'test-password'), 'utf8')).trim();
  client = new MongoClient(`mongodb://${encodeURIComponent(config.username)}:${encodeURIComponent(password)}@127.0.0.1:27019/admin?replicaSet=zhr_m033b_test_rs&authSource=admin`, { directConnection: true, serverSelectionTimeoutMS: 3000 });
  await client.connect(); await verifyDeployment(client, config);
  const auth = await client.db('admin').command({ connectionStatus: 1 });
  assert.ok(auth.authInfo.authenticatedUsers.some(user => user.user === config.username && user.db === 'admin'));
  const inventory = await client.db('admin').admin().listDatabases({ nameOnly: true });
  assert.ok(!inventory.databases.some(db => db.name === name));
  // An existing reservation is never adopted, removed or automatically retried.
  await fs.mkdir(evidence, { mode: 0o700 });
  const db = client.db(name);
  const scopedClient = { startSession: () => client.startSession(), db: databaseName => { assert.equal(databaseName, name); return db; } };
  const collection = await db.createCollection('financial_transactions'); initialized = true;
  ownedCollection = (await db.listCollections({ name: 'financial_transactions' }).toArray())[0].info.uuid.toString();
  const fixture = (type, amount, postedAt, status = 'POSTED') => ({ _id: new ObjectId(), transactionNo: 'SYNTHETIC-' + randomUUID(), type, amount, status, postedAt: new Date(postedAt), transactionAt: new Date('2000-01-01T00:00:00Z'), requestHash: 'SYNTHETIC_PRIVATE_FIELD' });
  await collection.insertMany([
   fixture('CASH_IN', 100, '2026-10-31T17:00:00Z'), fixture('CASH_IN', 200, '2026-11-02T00:00:00Z'), fixture('CASH_OUT', 50, '2026-11-02T00:00:00Z'),
   fixture('BOOK_TRANSFER', 70, '2026-11-03T00:00:00Z'), fixture('ALLOCATION_REALLOCATION', 30, '2026-11-03T00:00:00Z'), fixture('CASH_IN', 900, '2026-11-04T00:00:00Z', 'VOIDED'),
   fixture('CASH_IN', 7, '2026-10-31T16:59:59.999Z'), fixture('CASH_IN', 25, '2026-11-30T16:59:59.999Z'), fixture('CASH_IN', 11, '2026-11-30T17:00:00Z'),
   fixture('CASH_IN', 20, '2026-12-31T16:59:59.999Z'), fixture('CASH_IN', 40, '2026-12-31T17:00:00Z'),
   fixture('CASH_IN', 29, '2024-02-28T17:00:00Z'), fixture('CASH_IN', 99, '2024-02-29T17:00:00Z'), fixture('CASH_IN', 28, '2023-02-28T16:59:59.999Z'), fixture('CASH_IN', 99, '2023-02-28T17:00:00Z'),
   fixture('CASH_IN', new Double(Number.MAX_SAFE_INTEGER), '2026-05-01T00:00:00Z'),
   fixture('CASH_IN', new Double(Number.MAX_SAFE_INTEGER), '2026-04-01T00:00:00Z'), fixture('CASH_IN', 1, '2026-04-02T00:00:00Z'),
   fixture('CASH_IN', new Double(Number.MAX_SAFE_INTEGER + 1), '2026-03-01T00:00:00Z'), fixture('CASH_IN', 1.5, '2026-02-01T00:00:00Z'),
   fixture('CASH_IN', 100, '2026-07-10T00:00:00Z'), fixture('CASH_IN', 50, '2026-07-15T00:00:00Z'), fixture('CASH_IN', 25, '2026-07-15T00:00:00.001Z')
  ]);
  const repo = new CashFlowReadRepository({ client: scopedClient, databaseName: name, now });
  const read = month => repo.read({ month });
  const report = await read('2026-11');
  const cases = [
   ['Cash In totals and counts', () => assert.deepEqual(report.totals.cashIn, { amount: 325, count: 3 })],
   ['Cash Out totals and counts', () => assert.deepEqual(report.totals.cashOut, { amount: 50, count: 1 })],
   ['Book Transfer remains internal', () => assert.deepEqual(report.totals.bookTransfer, { amount: 70, count: 1 })],
   ['Reallocation remains internal', () => assert.deepEqual(report.totals.allocationReallocation, { amount: 30, count: 1 })],
   ['External net excludes internal movements', () => assert.equal(report.totals.netExternalMovement, 275)],
   ['WIB daily aggregation uses postedAt, not effective date', () => { assert.equal(report.daily[0].cashIn.amount, 100); assert.equal(report.daily[1].netExternalMovement, 150); }],
   ['Monthly and daily reconciliation', () => { for (const key of ['cashIn', 'cashOut']) for (const field of ['amount', 'count']) assert.equal(report.daily.reduce((sum, day) => sum + day[key][field], 0), report.totals[key][field]); }],
   ['POSTED-only filtering', () => assert.equal(report.totals.transactionCount, 6)],
   ['Exact WIB month edges', async () => { assert.equal(report.daily[29].cashIn.amount, 25); assert.equal((await read('2026-10')).totals.cashIn.amount, 7); }],
   ['December/January boundary', async () => { assert.equal((await read('2026-12')).totals.cashIn.amount, 31); assert.equal((await read('2027-01')).totals.cashIn.amount, 40); }],
   ['Leap and non-leap February', async () => { const leap = await read('2024-02'), ordinary = await read('2023-02'); assert.equal(leap.daily.length, 29); assert.equal(leap.daily[28].cashIn.amount, 29); assert.equal(ordinary.daily.length, 28); assert.equal(ordinary.totals.cashIn.amount, 28); }],
   ['Empty month', async () => { const empty = await read('2025-01'); assert.equal(empty.totals.transactionCount, 0); assert.ok(empty.daily.every(day => day.netExternalMovement === 0)); }],
   ['Decimal128 sums preserve maximum safe integer exactly', async () => { const raw = await collection.aggregate(cashFlowPipeline(parseCashFlowQuery({ month: '2026-05' }), now())).toArray(); assert.ok(raw[0].amount instanceof Decimal128); assert.equal(raw[0].amount.toString(), String(Number.MAX_SAFE_INTEGER)); assert.equal((await read('2026-05')).totals.cashIn.amount, Number.MAX_SAFE_INTEGER); }],
   ['Unsafe totals, unsafe amounts and fractional amounts fail closed', async () => { for (const month of ['2026-04', '2026-03', '2026-02']) await assert.rejects(read(month), CashFlowDataError); }],
   ['Exclusive cutoff', async () => { const limited = new CashFlowReadRepository({ client: scopedClient, databaseName: name, now: () => new Date('2026-07-15T00:00:00Z') }); assert.equal((await limited.read({ month: '2026-07' })).totals.cashIn.amount, 100); }],
   ['Late commit can change a later request with the same cutoff', async () => {
    const session = client.startSession(); session.startTransaction();
    const limited = new CashFlowReadRepository({ client: scopedClient, databaseName: name, now: () => new Date('2026-07-15T00:00:00Z') });
    try { await collection.insertOne(fixture('CASH_IN', 20, '2026-07-12T00:00:00Z'), { session }); assert.equal((await limited.read({ month: '2026-07' })).totals.cashIn.amount, 100); await session.commitTransaction(); assert.equal((await limited.read({ month: '2026-07' })).totals.cashIn.amount, 120); }
    finally { if (session.inTransaction()) await session.abortTransaction(); await session.endSession(); }
   }],
   ['Real repositories through HTTP injection preserve RBAC and public DTO', async () => {
    const id = new ObjectId(), state = { role: 'ADMIN' };
    const app = createApp({ cashFlow: repo, auth: { users: { findById: async () => ({ _id: id, role: state.role, status: 'ACTIVE' }) }, sessions: { isActive: async () => true }, authConfig: { jwtSecret: 'synthetic-report-integration-secret', cookieName: 'report_fixture', allowedOrigin: 'http://127.0.0.1:5173' } } });
    try { await app.ready(); const token = app.jwt.sign({ sub: id.toHexString(), jti: 'a'.repeat(64) });
     for (const role of ['ADMIN', 'FINANCE', 'VIEWER', 'anonymous']) { state.role = role; const response = await app.inject({ method: 'GET', url: '/api/v1/reports/cash-flow?month=2026-11', headers: role === 'anonymous' ? {} : { cookie: `report_fixture=${token}` } }); assert.equal(response.statusCode, role === 'anonymous' ? 401 : role === 'VIEWER' ? 403 : 200); if (response.statusCode === 200) assert.deepEqual(response.json(), report); assert.ok(!response.body.includes('SYNTHETIC_PRIVATE_FIELD')); }
    } finally { await app.close(); }
   }],
   ['Explain and index inventory without index provisioning', async () => {
    const plan = await collection.aggregate(cashFlowPipeline(parseCashFlowQuery({ month: '2026-11' }), now()), { maxTimeMS: 5000, allowDiskUse: false }).explain('executionStats');
    const cursor = plan.stages?.find(stage => stage.$cursor)?.$cursor ?? plan;
    const indexes = await collection.listIndexes().toArray();
    explainSummary = { indexes: indexes.map(index => ({ name: index.name, key: index.key })), winningPlan: cursor.queryPlanner?.winningPlan, executionStats: cursor.executionStats, pipelineStageNames: plan.stages?.map(stage => Object.keys(stage)[0]), maxTimeMS: 5000, allowDiskUse: false };
    assert.deepEqual(indexes.map(index => index.name), ['_id_']);
    assert.ok(JSON.stringify(plan).includes('COLLSCAN')); assert.ok(plan.stages || plan.queryPlanner);
   }],
   ['Namespace ownership and isolated inventory retained', async () => {
    const catalog = await db.listCollections().toArray(); assert.deepEqual(catalog.map(item => item.name), ['financial_transactions']); assert.equal(catalog[0].info.uuid.toString(), ownedCollection);
    const after = await client.db('admin').admin().listDatabases({ nameOnly: true }); assert.deepEqual(after.databases.map(db => db.name).filter(db => !inventory.databases.some(old => old.name === db)), [name]);
   }]
  ];
  for (const [label, run] of cases) { let failed = false; await t.test(label, async () => { try { await run(); results.push({ name: label, result: 'PASS' }); } catch { failed = true; results.push({ name: label, result: 'FAIL' }); throw new Error('Synthetic reporting assertion failed; retained evidence available'); } }); if (failed) throw new Error('Integration stopped without retry or cleanup'); }
 } catch (error) { throw new Error(`Reporting integration stopped: ${error.code ?? error.name}; no cleanup performed`); }
 finally {
  if (initialized) await fs.writeFile(path.join(evidence, 'results.json'), JSON.stringify({ database: name, results, explain: explainSummary }, null, 2), { mode: 0o600 });
  await client?.close();
 }
});
