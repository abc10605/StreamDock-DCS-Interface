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

// Big centred label (view.labelOnly): one line, or two when splitting at a space makes the text clearly larger.
function fitLabelLines(text, maxWidth, maxHeight, maxSize) {
    const clean = String(text).trim();
    let best = { lines: [clean], size: Math.max(8, Math.min(maxSize, maxWidth / Math.max(1, lineUnits(clean, true)))) };
    const spaces = [...clean].reduce((found, ch, index) => (ch === ' ' ? [...found, index] : found), []);
    for (const at of spaces) {
        const lines = [clean.slice(0, at).trim(), clean.slice(at + 1).trim()];
        if (!lines[0] || !lines[1]) continue;
        const size = Math.max(8, Math.min(maxSize, maxHeight / (2 * 1.15), maxWidth / Math.max(1, ...lines.map((line) => lineUnits(line, true)))));
        if (size > best.size * 1.15 && (best.lines.length === 1 || size > best.size)) best = { lines, size };
    }
    return best;
}

// view: { label, value, fraction (0..1 | null), lamp (0 | 1 | null), warn (bool), labelOnly (bool) }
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
    if (view.labelOnly && !hasValue) {
        const fitted = fitLabelLines(valueText, width * 0.92, height * 0.7, height * 0.5);
        const lineHeight = fitted.size * 1.15;
        const top = (height - lineHeight * fitted.lines.length) / 2;
        fitted.lines.forEach((line, index) => {
            body += `<text x="${width / 2}" y="${top + fitted.size * 0.92 + index * lineHeight}" font-family="Arial" font-size="${fitted.size}" font-weight="bold" text-anchor="middle" fill="${valueColor}">${escapeXml(line)}</text>`;
        });
    } else {
        body += `<text x="${width / 2}" y="${height * 0.6}" font-family="Arial" font-size="${valueSize}" font-weight="bold" text-anchor="middle" fill="${valueColor}">${escapeXml(valueText)}</text>`;
    }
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

// ---- mode selector: every option is listed and the active one is highlighted ----------------------------------------

const resolveSize = (size) => ({
    width: size?.width > 0 ? size.width : DEFAULT_SIZE.width,
    height: size?.height > 0 ? size.height : DEFAULT_SIZE.height
});

// Cells for `count` options below an optional title: one column while the rows stay tall enough to read, then more.
function selectorLayout(count, size, titled) {
    const { width, height } = resolveSize(size);
    const padX = width * 0.06;
    const top = titled ? height * 0.24 : height * 0.08;
    const bottom = height * 0.06;
    const availW = width - padX * 2;
    const availH = height - top - bottom;
    let columns = 1;
    while (columns < 3 && availH / Math.ceil(count / columns) < height * 0.17) columns++;
    const rows = Math.ceil(count / columns);
    const gap = Math.max(2, height * 0.02);
    const cellW = (availW - gap * (columns - 1)) / columns;
    const cellH = (availH - gap * (rows - 1)) / rows;
    const cells = [];
    for (let i = 0; i < count; i++) {
        const column = i % columns;
        const row = Math.floor(i / columns);
        cells.push({ x: padX + column * (cellW + gap), y: top + row * (cellH + gap), w: cellW, h: cellH });
    }
    return { width, height, cells };
}

// Index of the cell under a touch (the gaps between cells count for the nearest cell), or -1.
function selectorHitTest(count, size, titled, x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return -1;
    const { cells, width, height } = selectorLayout(count, size, titled);
    if (x < 0 || y < 0 || x > width || y > height) return -1;
    const slack = Math.max(2, height * 0.02);
    return cells.findIndex((c) => x >= c.x - slack && x <= c.x + c.w + slack && y >= c.y - slack && y <= c.y + c.h + slack);
}

// view: { title, items: [{ label, active }], warn, lampColor }
function renderSelector(view, size) {
    const titled = !!view.title;
    const items = view.items || [];
    const palette = LAMP_COLORS[view.lampColor] || LAMP_COLORS.green;
    const { width, height, cells } = selectorLayout(Math.max(1, items.length), size, titled);
    let body = `<rect width="${width}" height="${height}" fill="rgb(24,28,38)"/>`;
    if (titled) {
        const titleSize = Math.max(9, height * 0.13);
        body += `<text x="${width * 0.06}" y="${height * 0.18}" font-family="Arial" font-size="${titleSize}" fill="rgb(150,165,190)">${escapeXml(truncate(view.title, Math.floor(width * 0.88 / (titleSize * 0.56))))}</text>`;
    }
    if (!items.length) {
        body += `<text x="${width / 2}" y="${height * 0.6}" font-family="Arial" font-size="${height * 0.2}" font-weight="bold" text-anchor="middle" fill="rgb(255,170,60)">SETUP</text>`;
    }
    const longest = Math.max(1, ...items.map((item) => [...String(item.label)].length));
    items.forEach((item, index) => {
        const c = cells[index];
        const fontSize = Math.max(8, Math.min(c.h * 0.62, (c.w * 0.9) / (Math.min(longest, 8) * 0.58)));
        const label = truncate(String(item.label), Math.max(2, Math.floor((c.w * 0.92) / (fontSize * 0.56))));
        const radius = Math.min(c.h * 0.3, 8);
        body += item.active
            ? `<rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" rx="${radius}" fill="${palette.bg}" stroke="${palette.edge}" stroke-width="2"/>`
            : `<rect x="${c.x}" y="${c.y}" width="${c.w}" height="${c.h}" rx="${radius}" fill="rgb(40,46,60)"/>`;
        body += `<text x="${c.x + c.w / 2}" y="${c.y + c.h / 2 + fontSize * 0.34}" font-family="Arial" font-size="${fontSize}" ${item.active ? 'font-weight="bold" ' : ''}text-anchor="middle" fill="${item.active ? 'rgb(255,255,255)' : 'rgb(140,152,175)'}">${escapeXml(label)}</text>`;
    });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`;
    return `data:image/svg+xml;charset=utf8,${encodeURIComponent(svg)}`;
}

// ---- label: static text, no DCS data --------------------------------------------------------------------------------

const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const MAX_LABEL_LINES = 4;

// '#rrggbb' (colour input) -> 'rgb(r,g,b)', because '#' colours are not allowed in the SVG.
function toRgb(value, fallback) {
    const match = HEX_COLOR.exec(String(value ?? '').trim());
    if (!match) return fallback;
    const hex = match[1].length === 3 ? [...match[1]].map((c) => c + c).join('') : match[1];
    return `rgb(${parseInt(hex.slice(0, 2), 16)},${parseInt(hex.slice(2, 4), 16)},${parseInt(hex.slice(4, 6), 16)})`;
}

// Width of a line in em: CJK glyphs are about twice as wide as Latin ones, capitals and bold text are wider too.
const glyphUnits = (ch) => (ch.codePointAt(0) >= 0x2e80 ? 1 : (/[A-Z]/.test(ch) ? 0.75 : 0.58));
const lineUnits = (line, bold) => [...line].reduce((sum, ch) => sum + glyphUnits(ch), 0) * (bold ? 1.06 : 1);

// view: { text (lines separated by \n), fontSize (0 = fit automatically), color, background, align, bold }
function renderLabel(view, size) {
    const { width, height } = resolveSize(size);
    const lines = String(view.text ?? '').split(/\r?\n/).slice(0, MAX_LABEL_LINES);
    while (lines.length > 1 && !lines[lines.length - 1].trim()) lines.pop();
    const placeholder = !lines.some((line) => line.trim());
    if (placeholder) lines.splice(0, lines.length, 'LABEL');

    const padX = width * 0.06;
    const widest = Math.max(1, ...lines.map((line) => lineUnits(line, view.bold !== false)));
    const requested = Number(view.fontSize);
    const fitted = Math.max(8, Math.min((height * 0.84) / (lines.length * 1.2), (width - padX * 2) / widest, height * 0.5));
    const fontSize = requested > 0 ? Math.min(200, Math.max(6, requested)) : fitted;
    const lineHeight = fontSize * 1.2;
    const top = (height - lineHeight * lines.length) / 2;
    const align = ['left', 'right'].includes(view.align) ? view.align : 'center';
    const anchor = { left: 'start', center: 'middle', right: 'end' }[align];
    const x = { left: padX, center: width / 2, right: width - padX }[align];
    const color = placeholder ? 'rgb(95,105,125)' : toRgb(view.color, 'rgb(255,255,255)');

    let body = `<rect width="${width}" height="${height}" fill="${toRgb(view.background, 'rgb(24,28,38)')}"/>`;
    lines.forEach((line, index) => {
        const y = top + fontSize * 0.95 + index * lineHeight;
        body += `<text x="${x}" y="${y}" font-family="Arial" font-size="${fontSize}" ${view.bold === false ? '' : 'font-weight="bold" '}text-anchor="${anchor}" fill="${color}">${escapeXml(line)}</text>`;
    });
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`;
    return `data:image/svg+xml;charset=utf8,${encodeURIComponent(svg)}`;
}

module.exports = { renderKnob, renderSelector, renderLabel, selectorLayout, selectorHitTest, escapeXml, DEFAULT_SIZE };
