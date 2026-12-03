// Offline tests: pure logic, the repository checks, and the real plugin process against a fake StreamDock (WebSocket),
// a fake DCS-ExportScript (UDP) and a fake DCS-BIOS (multicast stream, command port).
// Set PLUGIN_ENTRY to test the bundled build, e.g. PLUGIN_ENTRY=build/index.js
const { results, startPlugin } = require('./harness');
const { unitTests, selectorRenderTests } = require('./unit.test');
const { lookupTests } = require('./lookup.test');
const { biosTests } = require('./bios.test');
const { translationTests, sharedDefaultsTests, hygieneTests } = require('./repo.test');
const rotaryTests = require('./integration/rotary');
const pushToggleTests = require('./integration/push-toggle');
const displayTests = require('./integration/display');
const propertyInspectorTests = require('./integration/property-inspector');
const dcsBiosTests = require('./integration/dcs-bios');
const keysTests = require('./integration/keys');
const selectorTests = require('./integration/selector');
const labelTests = require('./integration/label');
const springReturnTests = require('./integration/spring-return');
const formattingTests = require('./integration/formatting');
const conditionsTests = require('./integration/conditions');
const buttonOptionsTests = require('./integration/button-options');
const lifecycleTests = require('./integration/lifecycle');

// The groups share one plugin process and run in this order: later ones rely on the state the earlier ones left.
const integrationGroups = [
    rotaryTests,
    pushToggleTests,
    displayTests,
    propertyInspectorTests,
    dcsBiosTests,
    keysTests,
    selectorTests,
    labelTests,
    springReturnTests,
    formattingTests,
    conditionsTests,
    buttonOptionsTests,
    lifecycleTests,
];

async function integrationTests(dcsRoot, biosDocDir) {
    const ctx = await startPlugin(dcsRoot, biosDocDir);
    try {
        for (const group of integrationGroups) await group(ctx);
    } finally {
        await ctx.stop();
    }
}

(async () => {
    await hygieneTests();
    await sharedDefaultsTests();
    await translationTests();
    await unitTests();
    await selectorRenderTests();
    const dcsRoot = await lookupTests();
    const biosDocDir = await biosTests();
    await integrationTests(dcsRoot, biosDocDir);
    const failed = results.filter(([ok]) => !ok).length;
    console.log(`\n${results.length - failed}/${results.length} passed`);
    process.exit(failed ? 1 : 0);
})();
