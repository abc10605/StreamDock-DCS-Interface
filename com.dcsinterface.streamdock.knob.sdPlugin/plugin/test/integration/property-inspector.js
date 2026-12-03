// Messages from the Property Inspector: status, values and the ID lookup.
const assert = require('node:assert/strict');
const path = require('node:path');
const { test, PORTS } = require('../harness');

module.exports = async function propertyInspectorTests(ctx) {
    const { received, waitFor, emit, dcsRoot } = ctx;

    await test('Property Inspector: status and values replies', async () => {
        const infoFrom = received.length;
        emit('sendToPlugin', 'rotary', 'R1', { cmd: 'status' });
        const status = await waitFor(() => received.slice(infoFrom).find((m) => m.event === 'sendToPropertyInspector'
            && m.payload.event === 'status'), 'status reply');
        assert.equal(status.context, 'R1');
        assert.equal(status.payload.status.state, 'listening');
        assert.equal(status.payload.status.rxPort, PORTS.rx);
        assert.ok(status.payload.status.packets > 0);
        emit('sendToPlugin', 'rotary', 'R1', { cmd: 'values' });
        const values = await waitFor(() => received.slice(infoFrom).find((m) => m.event === 'sendToPropertyInspector'
            && m.payload.event === 'values'), 'values reply');
        assert.match(values.payload.text, /^400=/m);
    });

    await test('Property Inspector: ID Lookup init, chunked data, errors and persisted choice', async () => {
        const from = received.length;
        const replies = (name) => received.slice(from).filter((m) => m.event === 'sendToPropertyInspector' && m.payload.event === name);
        emit('sendToPlugin', 'rotary', 'R1', { cmd: 'lookupPath', path: dcsRoot });
        const modulesReply = (await waitFor(() => replies('lookupModules')[0], 'lookupModules')).payload;
        assert.equal(modulesReply.valid, true);
        assert.ok(modulesReply.modules.some((m) => m.id === 'TESTJET'));
        emit('sendToPlugin', 'rotary', 'R1', { cmd: 'lookupPath', path: 'Z:\\nope' });
        await waitFor(() => replies('lookupModules').length === 2, 'second lookupModules');
        assert.equal(replies('lookupModules')[1].payload.valid, false);

        emit('sendToPlugin', 'rotary', 'R1', { cmd: 'lookupData', path: dcsRoot, moduleId: 'TESTJET' });
        await waitFor(() => replies('lookupData').reduce((n, m) => n + m.payload.rows.length, 0) >= 403, 'all chunks');
        const chunks = replies('lookupData').map((m) => m.payload);
        assert.ok(chunks.length >= 3, 'rows are sent in chunks');
        assert.equal(chunks[0].offset, 0);
        assert.equal(chunks[0].total, 403);
        assert.ok(chunks.every((c) => c.rows.length <= 150));
        assert.ok(received.slice(from).some((m) => m.event === 'setGlobalSettings'
            && m.payload.lookup?.dcsPath === dcsRoot && m.payload.lookup.module === 'TESTJET'), 'saves path and module');

        emit('sendToPlugin', 'rotary', 'R1', { cmd: 'lookupData', path: dcsRoot, moduleId: 'NOELEMENTS' });
        const error = (await waitFor(() => replies('lookupError')[0], 'lookupError')).payload;
        assert.match(error.message, /no clickable cockpit data/);
        assert.ok(!/\[string/.test(error.message), 'Lua chunk prefix is stripped');

        emit('sendToPlugin', 'rotary', 'R1', { cmd: 'lookupInit' });
        const init = (await waitFor(() => replies('lookupInit')[0], 'lookupInit')).payload;
        assert.ok(Array.isArray(init.modules));
        assert.equal(typeof init.dcsPath, 'string');
    });
};
