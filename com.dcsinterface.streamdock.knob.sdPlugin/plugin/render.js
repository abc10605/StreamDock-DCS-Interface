// SVG for the knob screen. StreamDock renders SVG Tiny 1.2 only: no CSS, filters or '#' colours.

const DEFAULT_SIZE = { width: 176, height: 112 };

// bg / edge: lit background and frame ('fill' style); dot / dotEdge: indicator ('dot' style).
const LAMP_COLORS = {
    green: { bg: 'rgb(24,96,52)', edge: 'rgb(90,240,140)', dot: 'rgb(70,230,130)', dotEdge: 'rgb(190,255,215)' },
    amber: { bg: 'rgb(124,82,10)', edge: 'rgb(255,196,64)', dot: 'rgb(255,190,60)', dotEdge: 'rgb(255,232,170)' },
    red: { bg: 'rgb(124,26,26)', edge: 'rgb(255,96,96)', dot: 'rgb(255,84,84)', dotEdge: 'rgb(255,190,190)' },
    white: { bg: 'rgb(84,92,110)', edge: 'rgb(244,247,255)', dot: 'rgb(240,244,255)', dotEdge: 'rgb(255,255,255)' }
};

const escapeXml = (text) => String(text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');

// Approximate Arial glyph width so long text shrinks instead of overflowing.
const fitFont = (text, maxSize, maxWidth) => {
    const length = Math.max(1, [...String(text)].length);
    return Math.max(8, Math.min(maxSize, maxWidth / (length * 0.58)));
};

const truncate = (text, maxChars) => {
    const chars = [...String(text)];
    return chars.length > maxChars ? `${chars.slice(0, Math.max(1, maxChars - 1)).join('')}..` : chars.join('');
};

// view: { label, value, fraction (0..1 | null), lamp (0 | 1 | null), warn (bool) }
function renderKnob(view, size) {
    const width = size?.width > 0 ? size.width : DEFAULT_SIZE.width;
    const height = size?.height > 0 ? size.height : DEFAULT_SIZE.height;
    const pad = width * 0.08;

    // Without a value to show (push / toggle), the label itself becomes the main text.
    const hasValue = view.value !== null && view.value !== undefined;
    const labelSize = Math.max(9, height * 0.15);
    const label = hasValue ? truncate(view.label || '', Math.floor((width - pad * 3) / (labelSize * 0.56))) : '';
    const valueText = hasValue ? (view.value === '' ? '--' : String(view.value)) : (view.label || 'DCS');
    const valueSize = fitFont(valueText, height * 0.36, width - pad * 2);
    const valueColor = view.warn ? 'rgb(255,170,60)' : 'rgb(255,255,255)';

    const palette = LAMP_COLORS[view.lampColor] || LAMP_COLORS.green;
    const hasLamp = view.lamp !== null && view.lamp !== undefined;
    const fillStyle = view.lampStyle === 'fill';
    const lit = hasLamp && view.lamp;

    let body = `<rect width="${width}" height="${height}" fill="${fillStyle && lit ? palette.bg : 'rgb(24,28,38)'}"/>`;
    if (fillStyle && lit) {
        const edge = Math.max(3, Math.min(width, height) * 0.04);
        body += `<rect x="${edge / 2}" y="${edge / 2}" width="${width - edge}" height="${height - edge}" rx="${edge * 2}" fill="none" stroke="${palette.edge}" stroke-width="${edge}"/>`;
    }
    if (label) {
        body += `<text x="${pad}" y="${height * 0.22}" font-family="Arial" font-size="${labelSize}" fill="${fillStyle && lit ? 'rgb(225,240,230)' : 'rgb(150,165,190)'}">${escapeXml(label)}</text>`;
    }
    if (hasLamp && !fillStyle) {
        const r = height * 0.065;
        const cx = width - pad - r;
        const cy = height * 0.16;
        body += lit
            ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${palette.dot}" stroke="${palette.dotEdge}" stroke-width="1"/>`
            : `<circle cx="${cx}" cy="${cy}" r="${r}" fill="rgb(40,52,46)" stroke="rgb(80,95,88)" stroke-width="1"/>`;
    }
    body += `<text x="${width / 2}" y="${height * 0.6}" font-family="Arial" font-size="${valueSize}" font-weight="bold" text-anchor="middle" fill="${valueColor}">${escapeXml(valueText)}</text>`;
    if (view.fraction !== null && view.fraction !== undefined) {
        const trackX = pad;
        const trackW = width - pad * 2;
        const trackH = Math.max(4, height * 0.07);
        const trackY = height * 0.8;
        body += `<rect x="${trackX}" y="${trackY}" width="${trackW}" height="${trackH}" rx="${trackH / 2}" fill="rgb(56,64,82)"/>`;
        const fillW = Math.max(trackH, trackW * view.fraction);
        body += `<rect x="${trackX}" y="${trackY}" width="${fillW}" height="${trackH}" rx="${trackH / 2}" fill="rgb(90,165,255)"/>`;
    }

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`;
    return `data:image/svg+xml;charset=utf8,${encodeURIComponent(svg)}`;
}

module.exports = { renderKnob, escapeXml, DEFAULT_SIZE };
