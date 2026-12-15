import assert from 'node:assert/strict';
import test, { before } from 'node:test';
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

let routines;
before(async () => {
  const platform = path.resolve(path.dirname(fileURLToPath(import.meta.resolve('@praxa/sdk'))), '../../..');
  const result = await build({ stdin: { contents: `
    export { createPraxaPlatformRoutines, platformRoutineTrigger } from './source/node-agent-coordinator/praxa-platform-routines.ts';
    export { handleNativeRoutines } from ${JSON.stringify(path.join(platform, 'services/api/src/routes/native-routines.ts'))};
    export { nativeRoutineRepository } from ${JSON.stringify(path.join(platform, 'services/api/src/db/native-routines.ts'))};
    export { parseNativeRoutine } from ${JSON.stringify(path.join(platform, 'packages/sdk/src/contracts/native-routines.ts'))};
    export { nextRoutineRun, nextAfterOccurrence } from ${JSON.stringify(path.join(platform, 'services/api/src/scheduling/cron.ts'))};`,
    resolveDir: process.cwd(), loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', target: 'node22', write: false,
    alias: { '@praxa/sdk/contracts': path.join(platform, 'packages/sdk/src/contracts/index.ts') } });
  routines = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString('base64')}`);
});

const expiry = () => new Date(Date.now() + 7 * 86_400_000).toISOString();
const actor = { userId: 'user', productId: 'product', models: ['gpt-6-luna', 'gpt-6.1-sol'],
  capabilities: ['conversation.read', 'routines.read', 'routines.write', 'connectors.discover', 'connectors.read', 'connectors.write'],
  allowedAccountIds: ['account'] };
const request = input => new Request('https://agent.praxa.io/api/v1/routines', { method: 'POST',
  headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
const save = () => ({ conversationId: 'conversation', name: 'Morning', prompt: 'Read the chat and account.',
  trigger: { type: 'cron', schedule: '0 9 * * *', timeZone: 'UTC' }, isEnabled: true,
  selectedAccountId: 'account', idempotencyKey: 'exact-human-intent',
  consent: { readContext: true, expiresAt: expiry(), maxOperations: 10, maxRunsPerDay: 1, maxConcurrentRuns: 1,
    dataScope: ['routine.context', 'connected_account.read'] } });

test('human routine authoring binds server authority and exact consent without accepting client grants', async () => {
  const calls = [];
  const dependencies = { env: {}, authorize: async () => actor, synchronizeAccount: async () => {}, repository: {
    getConversation: async (_actor, id) => id === 'conversation' ? {} : null,
    getConnectedAccount: async () => ({ id: 'account', state: 'active', userId: 'user', productId: 'product' }),
    saveNativeRoutine: async (_actor, input) => { calls.push(input); return { id: 'routine' }; },
  } };
  const input = save(), submitted = request(input);
  assert.equal((await routines.handleNativeRoutines(submitted, new URL(submitted.url), actor, dependencies)).status, 201);
  assert.equal(calls[0].authority.model, 'gpt-6.1-sol');
  assert.deepEqual(calls[0].authority.grant.models, ['gpt-6.1-sol']);
  assert.deepEqual(calls[0].authority.grant.accountIds, ['account']);
  assert.ok(!calls[0].authority.grant.capabilities.includes('connectors.write'));
  assert.equal(calls[0].consent.maxOperations, 10);
  const forged = request({ ...save(), grant: { capabilities: ['connectors.write'] }, model: 'gpt-6-luna' });
  await assert.rejects(routines.handleNativeRoutines(forged, new URL(forged.url), actor, dependencies), error => error.status === 400);
  const denied = save(); denied.consent.readContext = false;
  const refused = request(denied);
  await assert.rejects(routines.handleNativeRoutines(refused, new URL(refused.url), actor, dependencies), error => error.status === 400);
  assert.equal(calls.length, 1);
});

test('unauthorized accounts and foreign chat identities cannot author a standing order', async () => {
  let mutations = 0;
  const dependencies = { env: {}, authorize: async () => ({ ...actor, allowedAccountIds: [] }), synchronizeAccount: async () => {}, repository: {
    getConversation: async (_actor, id) => id === 'conversation' ? {} : null,
    getConnectedAccount: async () => ({ id: 'account', state: 'active', userId: 'user', productId: 'product' }),
    saveNativeRoutine: async () => { mutations++; },
  } };
  const unauthorized = request(save());
  await assert.rejects(routines.handleNativeRoutines(unauthorized, new URL(unauthorized.url), actor, dependencies), error => error.status === 403);
  const foreign = request({ ...save(), conversationId: 'other-user-chat' });
  await assert.rejects(routines.handleNativeRoutines(foreign, new URL(foreign.url), actor, dependencies), error => error.status === 404);
  assert.equal(mutations, 0);
});

test('custom authorized-model routines use the trusted server catalog and parse opaque route identifiers', async () => {
  const model = 'custom-approved-route', calls = [];
  let authorizedModels = [model];
  const env = { PRAXA_MODEL_ROUTES_JSON: JSON.stringify({ version: 1, routes: [{ id: model, name: 'Custom approved model',
    provider: 'openai-responses', upstreamModel: 'provider-model', baseUrl: 'https://provider.example.test/v1', apiKeyEnv: 'PROVIDER_API_KEY',
    capabilities: { contextWindow: 4096, maxOutputTokens: 1024, thinking: false, tools: true } }] }) };
  const parsed = { id: 'routine', conversationId: 'conversation', revision: 1, name: 'Morning', prompt: 'Read the chat.',
    trigger: { type: 'cron', schedule: '0 9 * * *', timeZone: 'UTC' }, isEnabled: true, state: 'active', model,
    createdAt: new Date().toISOString() };
  assert.equal(routines.parseNativeRoutine(parsed).model, model);
  assert.throws(() => routines.parseNativeRoutine({ ...parsed, model: 'https://client-provider.test' }), /route identifier/);
  const dependencies = { env, authorize: async () => ({ ...actor, models: authorizedModels }), synchronizeAccount: async () => {}, repository: {
    getConversation: async () => ({}), getConnectedAccount: async () => ({ id: 'account', state: 'active', userId: 'user', productId: 'product' }),
    saveNativeRoutine: async (_actor, input) => { calls.push(input); return parsed; },
  } };
  const submitted = request(save());
  assert.equal((await routines.handleNativeRoutines(submitted, new URL(submitted.url), actor, dependencies)).status, 201);
  assert.equal(calls[0].authority.model, model); assert.deepEqual(calls[0].authority.grant.models, [model]);
  authorizedModels = ['route-absent-from-server-catalog'];
  const stale = request(save());
  await assert.rejects(routines.handleNativeRoutines(stale, new URL(stale.url), actor, dependencies), error => error.status === 403);
  assert.equal(calls.length, 1);
});

test('one-time schedules are consumed without another future occurrence', () => {
  const at = '2026-10-09T09:00:00.000Z', trigger = { type: 'once', at, timeZone: 'UTC' };
  assert.equal(routines.nextRoutineRun(trigger, Date.parse('2026-10-08T09:00:00Z')), at);
  assert.equal(routines.nextAfterOccurrence(trigger, at, Date.parse(at)), null);
  assert.throws(() => routines.nextRoutineRun(trigger, Date.parse(at)), /future time/);
  assert.deepEqual(routines.platformRoutineTrigger({ kind: 'schedule', cadence: 'daily', hour: 9, minute: 30,
    daysOfWeek: [1, 2, 3, 4, 5] }, 'America/New_York'), { type: 'cron', schedule: '30 9 * * 1,2,3,4,5', timeZone: 'America/New_York' });
});

test('the durable manual-run RPC returns its raw public run receipt', async () => {
  const run = { id: 'run', routineId: 'routine', revision: 1, conversationId: 'conversation', occurredAt: new Date().toISOString(), state: 'pending' };
  const calls = [];
  const repository = routines.nativeRoutineRepository({ rpc: async (...arguments_) => { calls.push(arguments_); return run; } });
  assert.deepEqual(await repository.runNativeRoutine(actor, 'routine', { expectedRevision: 1, idempotencyKey: 'manual-intent' }), run);
  assert.equal(calls[0][0], 'praxa_platform_human_routine_run');
  assert.deepEqual(calls[0][2], { p_routine_id: 'routine', p_expected_revision: 1, p_idempotency_key: 'manual-intent' });
});

test('human Run now invokes the existing standing-order gate without authoring replacement consent', async () => {
  const calls = [], run = { id: 'run', routineId: 'model-routine', revision: 4, conversationId: 'conversation',
    occurredAt: new Date().toISOString(), state: 'pending' };
  let currentAuthority = actor;
  const dependencies = { env: {}, authorize: async () => currentAuthority, repository: {
    runNativeRoutine: async (...arguments_) => { calls.push(arguments_); return run; },
    saveNativeRoutine: async () => { throw new Error('A manual run must retain its existing standing order'); },
  } };
  const manual = () => new Request('https://agent.praxa.io/api/v1/routines/model-routine/run', { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ expectedRevision: 4, idempotencyKey: 'human-run-intent' }) });
  const submitted = manual(), response = await routines.handleNativeRoutines(submitted, new URL(submitted.url), actor, dependencies);
  assert.equal(response.status, 202); assert.deepEqual(await response.json(), run);
  assert.deepEqual(calls[0], [actor, 'model-routine', { expectedRevision: 4, idempotencyKey: 'human-run-intent' }]);
  currentAuthority = { ...actor, capabilities: [] };
  const revoked = manual();
  await assert.rejects(routines.handleNativeRoutines(revoked, new URL(revoked.url), actor, dependencies), error => error.status === 403);
  assert.equal(calls.length, 1);
});

test('manual-run uncertainty reuses its durable key and reads older unresolved history', async () => {
  const stored = { id: 'routine', conversationId: 'conversation', revision: 1, name: 'Morning', prompt: 'Read chat.',
    trigger: { type: 'cron', schedule: '0 9 * * *', timeZone: 'UTC' }, isEnabled: true,
    state: 'active', model: 'gpt-6.1-sol', createdAt: new Date().toISOString() };
  const keys = [], history = [], row = { id: 'run', routineId: 'routine', revision: 1, conversationId: 'conversation',
    occurredAt: new Date().toISOString(), state: 'pending' };
  let uncertain = true, olderUnknown = false;
  const adapter = routines.createPraxaPlatformRoutines({ client: { nativeRoutines: {
    get: async () => stored, list: async () => ({ items: [stored] }),
    history: async (_id, query) => { history.push(query.cursor); return query.cursor
      ? { items: olderUnknown ? [{ ...row, id: 'older', state: 'outcome_unknown' }] : [] }
      : { items: [], nextCursor: 'older-page' }; },
    run: async (_id, input) => { keys.push(input.idempotencyKey); if (uncertain) { uncertain = false; throw new Error('Connection lost after admission'); } return row; },
  } }, resolveConversation: async () => ({ conversationId: 'conversation' }), isPlatform: async () => true,
  getRoster: () => [], assertCurrent() {}, postEvent() {} });
  const args = { id: 'desktop-chat', automationId: 'routine' }, signal = new AbortController().signal;
  await assert.rejects(adapter.dispatch('runAgentAutomationNow', args, signal), /Connection lost/);
  await adapter.dispatch('runAgentAutomationNow', args, signal);
  assert.equal(keys.length, 2); assert.equal(keys[0], keys[1]); assert.ok(history.includes('older-page'));
  adapter.dispose();
  const fresh = routines.createPraxaPlatformRoutines({ client: { nativeRoutines: {
    get: async () => stored, history: async (_id, query) => query.cursor
      ? { items: [{ ...row, state: 'outcome_unknown' }] } : { items: [], nextCursor: 'older-page' },
    run: async () => { throw new Error('must not admit'); },
  } }, resolveConversation: async () => ({ conversationId: 'conversation' }), isPlatform: async () => true,
  getRoster: () => [], assertCurrent() {}, postEvent() {} });
  await assert.rejects(fresh.dispatch('runAgentAutomationNow', args, signal), /unresolved/); fresh.dispose();
});

test('optional account inventory outage preserves chat-only authoring while authorization remains fail closed', async () => {
  let status = 503;
  const adapter = routines.createPraxaPlatformRoutines({ client: { connectors: { list: async () => { throw { status }; } } },
    resolveConversation: async () => ({ conversationId: 'conversation' }), isPlatform: async () => true,
    getRoster: () => [], assertCurrent() {}, postEvent() {} });
  const signal = new AbortController().signal;
  const configuration = await adapter.dispatch('getPraxaRoutineConfiguration', { id: 'desktop-chat' }, signal);
  assert.equal(configuration.value.harness, 'platform');
  assert.equal(configuration.value.accountsUnavailable, true);
  assert.deepEqual(configuration.value.accounts, []);
  status = 403;
  await assert.rejects(adapter.dispatch('getPraxaRoutineConfiguration', { id: 'desktop-chat' }, signal), error => error.status === 403);
  adapter.dispose();
});
