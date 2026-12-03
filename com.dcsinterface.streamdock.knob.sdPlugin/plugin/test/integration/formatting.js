// Scaling and substring of the shown value.
const assert = require('node:assert/strict');
const { test, sleep, biosFrame } = require('../harness');

module.exports = async function formattingTests(ctx) {
    const { sendState, sendBios, waitFor, appear, appearKey, images, lastSvg, rotary } = ctx;

    await test('scaling shows analog values as degrees / percent (DCS-BIOS and ExportScript, knob and key)', async () => {
        const deg = { scale_enabled: true, scale_wrap: true, scale_suffix: '°' };
        appear('rotary', 'SC1', { source: 'bios', bios_module: 'F-TEST', bios_control: 'DIAL_VAR', label: 'HDG', ...deg });
        appear('rotary', 'SC2', { source: 'bios', bios_module: 'F-TEST', bios_control: 'DIAL_VAR', label: 'RAW' });
        appearKey('keypush', 'SC3', { source: 'bios', bios_module: 'F-TEST', bios_control: 'BTN_SET', bios_value_control: 'DIAL_VAR', label: 'PCT',
            scale_enabled: true, scale_out_max: '100', scale_suffix: '%' });
        appearKey('keypush', 'SC4', { source: 'bios', bios_module: 'F-TEST', bios_control: 'BTN_SET', bios_value_control: 'KNOB_SEL', label: 'SEL', ...deg });
        appear('rotary', 'SC5', { device_id: '25', button_id: '3001', dcs_id_increment_monitor: '580', increment_value: '0.1', increment_min: '0', increment_max: '1', label: 'ES',
            scale_enabled: true, scale_in_max: '1', scale_out_max: '360', scale_suffix: '°' });
        appearKey('keypush', 'SC6', { device_id: '12', button_id: '3296', dcs_id_string_monitor: '581', label: 'TXT', ...deg });
        await waitFor(() => ['SC1', 'SC2', 'SC3', 'SC4', 'SC5', 'SC6'].every((c) => images(c).length), 'SC images');
        await sendBios(biosFrame({ knob: 2, dial: 32768 }));
        await waitFor(() => lastSvg('SC2').includes('>32768<'), 'raw value without scaling');
        await waitFor(() => lastSvg('SC1').includes('>180°<'), 'dial value as degrees');
        await waitFor(() => lastSvg('SC3').includes('>50%<'), 'value control as percent');
        await waitFor(() => lastSvg('SC4').includes('>0°<') && !lastSvg('SC4').includes('>2<'), 'a selector value (2 of 65535) is scaled too when asked');
        sendState('H*580=0.5:581=ABC');
        await waitFor(() => lastSvg('SC5').includes('>180°<'), 'ExportScript rotary value as degrees');
        await waitFor(() => lastSvg('SC6').includes('>ABC<'), 'text from ExportScript is not scaled');
        sendState('H*581=0.25');
        await waitFor(() => lastSvg('SC6').includes('>0°<') && !lastSvg('SC6').includes('0.25'), 'a numeric text value is scaled');
        assert.ok(!lastSvg('SC1').includes('#'));
    });

    await test('substring of the shown value (DCS-BIOS and ExportScript, after scaling; "--" and warnings stay)', async () => {
        const bios = { source: 'bios', bios_module: 'F-TEST', bios_control: 'BTN_SET', bios_value_control: 'DISP' };
        appearKey('keypush', 'SU1', { ...bios, substr_start: '3', label: 'A' });
        appearKey('keypush', 'SU2', { ...bios, substr_start: '-2', substr_length: '1', label: 'B' });
        appearKey('keypush', 'SU3', { device_id: '12', button_id: '3297', dcs_id_string_monitor: '590', substr_start: '2', substr_length: '3', label: 'C' });
        appear('rotary', 'SU4', { source: 'bios', bios_module: 'F-TEST', bios_control: 'DIAL_VAR', scale_enabled: true, scale_wrap: true, scale_suffix: '°',
            substr_start: '1', substr_length: '3', label: 'D' });
        appearKey('keypush', 'SU5', { ...bios, substr_start: 'x', label: 'E' });
        appearKey('keypush', 'SU6', { device_id: '12', button_id: '3298', dcs_id_string_monitor: '599', substr_start: '2', label: 'F' });
        appearKey('keypush', 'SU7', { source: 'bios', bios_module: 'F-TEST', substr_start: '2', label: 'G' });
        await waitFor(() => ['SU1', 'SU2', 'SU3', 'SU4', 'SU5', 'SU6', 'SU7'].every((c) => images(c).length), 'SU images');
        assert.ok(lastSvg('SU6').includes('>--<'), 'no data yet: the placeholder is not cut');
        assert.ok(lastSvg('SU7').includes('>SETUP<'), 'a set-up warning is not cut');
        await sendBios(biosFrame({ knob: 2, dial: 32768, text: 'AB12' }));
        await waitFor(() => lastSvg('SU1').includes('>12<'), 'position 3 to the end');
        await waitFor(() => lastSvg('SU2').includes('>1<'), 'one character, counted from the end');
        await waitFor(() => lastSvg('SU4').includes('>180<'), 'cut after scaling: 180 degrees without the unit');
        await waitFor(() => lastSvg('SU5').includes('>AB12<'), 'invalid start: unchanged');
        sendState('H*590=ABCDEF');
        await waitFor(() => lastSvg('SU3').includes('>BCD<'), 'ExportScript text');
        sendState('H*599=');
        await sleep(150);
        assert.ok(lastSvg('SU6').includes('>--<'), 'an empty ExportScript value stays a placeholder');
    });
};
