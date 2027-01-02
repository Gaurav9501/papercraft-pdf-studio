
import * as pdfjs from 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.mjs';
import { PDFDocument, degrees } from 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/+esm';
import { renderEditablePdfText } from './pdf-text-editor.js';
import { enablePageCursor } from './page-cursor.js';
import {
  PDFDocument,
  degrees,
  StandardFonts,
  rgb
} from 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/+esm';


pdfjs.GlobalWorkerOptions.workerSrc =
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.mjs';

const $ = id => document.getElementById(id);

const base = $('base');
const over = $('overlay');
const ctx = over.getContext('2d');

const PDF_ENGINE_URL =
  window.PDF_ENGINE_URL || 'http://localhost:8080';

let sources = [];
let pages = [];
let index = 0;
let tool = 'select';
let selected = -1;
let zoom = 1;
let drag = null;
let undo = [];
let redo = [];
let name = 'Untitled';
let id = crypto.randomUUID();
let renderId = 0;
let mode = 'open';

let textStyle = {
  bold: false,
  italic: false,
  underline: false
};

let pendingImage = null;

const imageCache = new Map();
const pdfAnalysisCache = new Map();

const clone = x => JSON.parse(JSON.stringify(x));

const current = () => pages[index];

const status = s => {
  $('status').textContent = s;
};

function snapshot() {
  undo.push(clone(pages));

  if (undo.length > 40) {
    undo.shift();
  }

  redo = [];

  buttons();
}

function buttons() {
  $('undo').disabled = !undo.length;
  $('redo').disabled = !redo.length;

  $('page').textContent = pages.length
    ? `Page ${index + 1} / ${pages.length}`
    : 'No document';

  $('filename').textContent = name;

  $('undoRibbon').disabled = !undo.length;
  $('redoRibbon').disabled = !redo.length;
}

function hint(s) {
  $('hint').textContent = s;
}

/* ==========================================
   IMAGE HANDLING
========================================== */

function img(src) {
  if (!imageCache.has(src)) {
    imageCache.set(src, new Promise((resolve, reject) => {
      const image = new Image();

      image.onload = () => resolve(image);
      image.onerror = reject;

      image.src = src;
    }));
  }

  return imageCache.get(src);
}

async function preload(p) {
  for (const m of p.marks || []) {
    if (m.type === 'image') {
      const image = await img(m.src);
      imageCache.get(m.src).ready = image;
    }
  }
}

/* ==========================================
   ANNOTATION DRAWING
========================================== */

function drawMark(c, m, w, h) {
  c.save();

  c.translate(m.x * w, m.y * h);
  c.rotate((m.rot || 0) * Math.PI / 180);

  c.fillStyle = m.color || '#172b4d';
  c.strokeStyle = m.color || '#172b4d';

  const s = w / 1000;

  if (m.type === 'text') {
    const weight = m.bold ? 'bold ' : '';
    const italic = m.italic ? 'italic ' : '';
    const font = m.font || 'Arial';

    c.font = `${weight}${italic}${m.size * s}px "${font}"`;
    c.textBaseline = 'top';
    c.fillText(m.text, 0, 0);

    if (m.underline) {
      const textWidth = c.measureText(m.text).width;

      c.lineWidth = Math.max(1, m.size * s / 16);

      c.beginPath();
      c.moveTo(0, m.size * s * 1.08);
      c.lineTo(textWidth, m.size * s * 1.08);
      c.stroke();
    }
  }

  if (m.type === 'cover' || m.type === 'highlight') {
    c.globalAlpha = m.type === 'highlight' ? .35 : 1;

    c.fillStyle = m.type === 'cover'
      ? '#fff'
      : m.color;

    c.fillRect(0, 0, m.w * w, m.h * h);
  }

  if (m.type === 'draw') {
    c.lineWidth = m.stroke * s;
    c.lineCap = 'round';
    c.lineJoin = 'round';

    c.beginPath();

    m.points.forEach((p, i) => {
      if (i) {
        c.lineTo(p[0] * w, p[1] * h);
      } else {
        c.moveTo(p[0] * w, p[1] * h);
      }
    });

    c.stroke();
  }

  if (m.type === 'image') {
    const image = imageCache.get(m.src);

    if (image && image.ready) {
      c.drawImage(
        image.ready,
        0,
        0,
        m.w * w,
        m.h * h
      );
    }
  }

  c.restore();
}

/* ==========================================
   ANNOTATION COORDINATES
========================================== */

function canonical() {
  return current()?.rot % 180
    ? [over.height, over.width]
    : [over.width, over.height];
}

function bounds(m) {
  let w = m.w || .2;
  let h = m.h || .04;

  if (m.type === 'text') {
    const [pageWidth, pageHeight] = canonical();

    ctx.font = `${m.size * pageWidth / 1000}px "${m.font || 'Arial'}"`;

    w = ctx.measureText(m.text).width / pageWidth;

    h =
      m.size *
      pageWidth /
      1000 /
      pageHeight *
      1.2;
  }

  if (m.type === 'draw') {
    const xs = m.points.map(p => p[0]);
    const ys = m.points.map(p => p[1]);

    return {
      x: m.x + Math.min(...xs),
      y: m.y + Math.min(...ys),
      w: Math.max(...xs) - Math.min(...xs),
      h: Math.max(...ys) - Math.min(...ys)
    };
  }

  return {
    x: m.x,
    y: m.y,
    w,
    h
  };
}

function orient(c) {
  const r = current()?.rot || 0;

  const w = over.width;
  const h = over.height;

  if (r === 90) {
    c.translate(w, 0);
    c.rotate(Math.PI / 2);
  } else if (r === 180) {
    c.translate(w, h);
    c.rotate(Math.PI);
  } else if (r === 270) {
    c.translate(0, h);
    c.rotate(-Math.PI / 2);
  }
}

/* ==========================================
   PAINT
========================================== */

function paint() {
  ctx.clearRect(0, 0, over.width, over.height);

  const p = current();

  if (!p) return;

  ctx.save();

  const [w, h] = canonical();

  orient(ctx);

  (p.marks || []).forEach(m => {
    drawMark(ctx, m, w, h);
  });

  if (drag?.preview) {
    drawMark(ctx, drag.preview, w, h);
  }

  if (selected >= 0 && p.marks[selected]) {
    const m = p.marks[selected];
    const b = bounds(m);

    ctx.save();

    ctx.strokeStyle = '#4f46e5';
    ctx.setLineDash([5, 4]);

    ctx.strokeRect(
      b.x * w,
      b.y * h,
      b.w * w,
      b.h * h
    );

    ctx.restore();
  }

  ctx.restore();
}

/* ==========================================
   PDF TEXT EDITOR INTEGRATION
========================================== */

function clearTextLayer() {
  const layer = $('textLayer');

  if (!layer) return;

  layer.replaceChildren();

  layer.onpointerdown = null;
  layer.style.width = base.width + 'px';
  layer.style.height = base.height + 'px';
}

function pdfFontFamily(name) {
  const value = String(name || '').toLowerCase();

  if (
    value.includes('courier') ||
    value.includes('mono')
  ) {
    return 'Courier New';
  }

  if (
    value.includes('times') ||
    value.includes('serif')
  ) {
    return 'Times New Roman';
  }

  if (
    value.includes('symbol') ||
    value.includes('dingbat')
  ) {
    return 'serif';
  }

  return 'Arial';
}

function to64(bytes) {
  let s = '';

  for (let i = 0; i < bytes.length; i += 32768) {
    s += String.fromCharCode(
      ...bytes.subarray(i, i + 32768)
    );
  }

  return btoa(s);
}

function from64(s) {
  return Uint8Array.from(
    atob(s),
    c => c.charCodeAt(0)
  );
}

async function getPdfAnalysis(sourceIndex) {
  if (pdfAnalysisCache.has(sourceIndex)) {
    return pdfAnalysisCache.get(sourceIndex);
  }

  const source = sources[sourceIndex];

  if (!source) {
    throw new Error('PDF source not found.');
  }

  const promise = (async () => {
    const bytes = from64(source.bytes);

    const form = new FormData();

    form.append(
      'file',
      new Blob([bytes], {
        type: 'application/pdf'
      }),
      `document-${sourceIndex}.pdf`
    );

    const response = await fetch(
      `${PDF_ENGINE_URL}/api/pdf/analyze`,
      {
        method: 'POST',
        body: form
      }
    );

    if (!response.ok) {
      throw new Error(await response.text());
    }

    return response.json();
  })();

  pdfAnalysisCache.set(sourceIndex, promise);

  try {
    return await promise;
  } catch (error) {
    pdfAnalysisCache.delete(sourceIndex);
    throw error;
  }
}

/*
 * Render existing editable PDF text first.
 * Only after that, attach the free-text insertion handler.
 *
 * IMPORTANT:
 * renderEditablePdfText() clears the text layer internally.
 * Therefore enablePageCursor() must run AFTER it.
 */
async function renderPdfBoxText(pageState, viewport, seq) {
  const layer = $('textLayer');

  if (!layer) return;

  layer.replaceChildren();
  layer.onpointerdown = null;

  layer.style.pointerEvents = 'auto';
  layer.style.cursor = 'text';
  layer.style.transformOrigin = 'top left';

  layer.style.width = `${base.width}px`;
  layer.style.height = `${base.height}px`;

  try {
    await renderEditablePdfText({
      pageState,
      viewport,
      seq,
      getRenderId: () => renderId,
      base,
      layer,
      getPdfAnalysis,
      snapshot,
      status
    });
  } catch (error) {
    console.error('PDF text analysis failed:', error);

    status(
      'Text analysis unavailable. You can still add new text.'
    );
  }

  if (seq !== renderId) return;

  // Attach the blank-page text insertion handler only after
  // the existing editable paragraphs have been rendered.
  enablePageCursor({
    layer,
    pageState,
    base,
    snapshot,
    status
  });
}

/* ==========================================
   RENDER PDF PAGE
========================================== */

async function render() {
  const seq = ++renderId;

  buttons();

  $('empty').hidden = !!pages.length;
  $('paper').hidden = !pages.length;

  if (!pages.length) {
    clearTextLayer();
    return;
  }

  const p = current();

  status('Rendering…');

  try {
    const doc = sources[p.src].doc;
    const pg = await doc.getPage(p.num);

    const v = pg.getViewport({
      scale: 1.5,
      rotation: (pg.rotate + p.rot) % 360
    });

    const tmp = document.createElement('canvas');

    tmp.width = Math.ceil(v.width);
    tmp.height = Math.ceil(v.height);

    await pg.render({
      canvasContext: tmp.getContext('2d'),
      viewport: v
    }).promise;

    await preload(p);

    if (seq !== renderId) return;

    base.width = over.width = tmp.width;
    base.height = over.height = tmp.height;

    base.getContext('2d').clearRect(
      0,
      0,
      base.width,
      base.height
    );

    base.getContext('2d').drawImage(tmp, 0, 0);

    resize();
    paint();

    await renderPdfBoxText(p, v, seq);

    if (seq !== renderId) return;

    status('Ready');

  } catch (e) {
    if (seq === renderId) {
      status(e.message);
      console.error(e);
    }
  }
}

/* ==========================================
   ZOOM
========================================== */

function resize() {
  const scale = zoom / 1.5;

  const w = base.width * scale;
  const h = base.height * scale;

  for (const c of [base, over]) {
    c.style.width = w + 'px';
    c.style.height = h + 'px';
  }

  $('paper').style.width = w + 'px';
  $('paper').style.height = h + 'px';

  const textLayer = $('textLayer');

  textLayer.style.width = base.width + 'px';
  textLayer.style.height = base.height + 'px';

  textLayer.style.transform = `scale(${scale})`;
  textLayer.style.transformOrigin = 'top left';

  $('zoom').textContent =
    Math.round(zoom * 100) + '%';
}

/* ==========================================
   PDF LOADING
========================================== */

async function addPDF(file, append = false) {
  if (!file) return;

  status('Loading…');

  try {
    const bytes = new Uint8Array(
      await file.arrayBuffer()
    );

    const doc = await pdfjs.getDocument({
      data: bytes.slice()
    }).promise;

    if (!append) {
      sources = [];
      pages = [];
      undo = [];
      redo = [];

      pdfAnalysisCache.clear();

      name = file.name;
      id = crypto.randomUUID();

    } else {
      snapshot();
    }

    const src = sources.length;

    sources.push({
      bytes: to64(bytes),
      doc
    });

    for (let n = 1; n <= doc.numPages; n++) {
      pages.push({
        src,
        num: n,
        rot: 0,
        marks: [],
        textEdits: {},
        freeText: []
      });
    }

    index = append
      ? pages.length - doc.numPages
      : 0;

    selected = -1;

    await render();

  } catch (e) {
    status('Cannot open PDF: ' + e.message);
    console.error(e);
  }
}

/* ==========================================
   FILE PICKERS
========================================== */

function choose(m) {
  mode = m;
  $('pdfFile').click();
}

['open', 'start'].forEach(x => {
  $(x).onclick = () => choose('open');
});

$('merge').onclick = () => choose('append');

$('pdfFile').onchange = e => {
  addPDF(
    e.target.files[0],
    mode === 'append'
  );

  e.target.value = '';
};

/* ==========================================
   TOOLS
========================================== */

function setTool(t) {
  tool = t;
  selected = -1;

  document.querySelectorAll('[data-tool]').forEach(b => {
    b.classList.toggle('active', b.dataset.tool === t);
  });

  const messages = {
    select: 'Click an annotation to select and drag it.',
    text: 'Click on the page to add formatted text.',
    replace: 'Click existing text to edit it.',
    highlight: 'Drag across an area to highlight.',
    draw: 'Draw freehand on the page.',
    image: 'Choose an image and click to place it.',
    cover: 'Drag a white rectangle over content.'
  };

  hint(messages[t] || 'Choose a tool.');

  paint();
}

document.querySelectorAll('[data-tool]').forEach(b => {
  b.onclick = () => {
    setTool(b.dataset.tool);

    if (tool === 'image') {
      $('imgFile').click();
    }
  };
});

/* ==========================================
   IMAGE PICKER
========================================== */

$('imgFile').onchange = async e => {
  const f = e.target.files[0];

  if (f) {
    pendingImage = await new Promise(resolve => {
      const fr = new FileReader();

      fr.onload = () => resolve(fr.result);

      fr.readAsDataURL(f);
    });

    const image = await img(pendingImage);

    imageCache.get(pendingImage).ready = image;
  }

  e.target.value = '';
};

/* ==========================================
   POSITION MAPPING
========================================== */

function pos(e) {
  const r = over.getBoundingClientRect();

  const x = Math.max(
    0,
    Math.min(1, (e.clientX - r.left) / r.width)
  );

  const y = Math.max(
    0,
    Math.min(1, (e.clientY - r.top) / r.height)
  );

  switch (current()?.rot) {
    case 90:
      return { x: y, y: 1 - x };

    case 180:
      return { x: 1 - x, y: 1 - y };

    case 270:
      return { x: 1 - y, y: x };

    default:
      return { x, y };
  }
}

function hit(p) {
  const a = current().marks;

  for (let i = a.length - 1; i >= 0; i--) {
    const b = bounds(a[i]);

    if (
      p.x >= b.x - .008 &&
      p.x <= b.x + b.w + .008 &&
      p.y >= b.y - .008 &&
      p.y <= b.y + b.h + .008
    ) {
      return i;
    }
  }

  return -1;
}

/* ==========================================
   TEXT FORMATTING
========================================== */

const color = () => $('color').value;

const size = () => Math.max(
  8,
  Math.min(150, +$('font').value || 22)
);

const stroke = () => Math.max(
  1,
  Math.min(40, +$('stroke').value || 4)
);

function currentTextStyle() {
  return {
    font: $('wordFont').value,
    size: Math.max(
      8,
      Math.min(150, +$('wordSize').value || 22)
    ),
    color: $('wordColor').value,
    bold: textStyle.bold,
    italic: textStyle.italic,
    underline: textStyle.underline
  };
}

function addTextAt(p, text) {
  snapshot();

  current().marks.push({
    type: 'text',
    x: p.x,
    y: p.y,
    text,
    ...currentTextStyle()
  });

  selected = current().marks.length - 1;

  paint();
}

/* ==========================================
   CANVAS INTERACTION
========================================== */

over.onpointerdown = e => {
  if (!current()) return;

  const p = pos(e);
  const a = current().marks;

  if (tool === 'select') {
    selected = hit(p);

    if (selected >= 0) {
      snapshot();

      drag = {
        start: p,
        original: clone(a[selected]),
        index: selected
      };

      over.setPointerCapture(e.pointerId);
    }

    paint();
    return;
  }

  if (tool === 'text' || tool === 'replace') {
    const text = prompt(
      tool === 'replace'
        ? 'Replacement text:'
        : 'Text to add:'
    );

    if (!text) return;

    if (tool === 'replace') {
      const [w, h] = canonical();

      ctx.font = `${size() * w / 1000}px Arial`;

      let width = +prompt(
        'Width of whiteout in page pixels (at 100%):',
        Math.ceil(ctx.measureText(text).width / 1.5 + 12)
      );

      if (!Number.isFinite(width) || width <= 0) {
        width = 100;
      }

      snapshot();

      a.push({
        type: 'cover',
        x: p.x,
        y: p.y,
        w: width * 1.5 / w,
        h: size() * w / 1000 * 1.3 / h
      });

      a.push({
        type: 'text',
        x: p.x,
        y: p.y,
        text,
        ...currentTextStyle()
      });

      selected = a.length - 1;

      paint();
      return;
    }

    addTextAt(p, text);
    return;
  }

  if (tool === 'image') {
    if (!pendingImage) {
      $('imgFile').click();
      return;
    }

    snapshot();

    const image = imageCache.get(pendingImage).ready;
    const [w, h] = canonical();

    const mw = .25;

    const mh =
      mw *
      w /
      h *
      (image.height / image.width);

    a.push({
      type: 'image',
      x: p.x,
      y: p.y,
      w: mw,
      h: mh,
      src: pendingImage
    });

    selected = a.length - 1;

    paint();
    return;
  }

  if (
    ['draw', 'highlight', 'cover'].includes(tool)
  ) {
    const m = tool === 'draw'
      ? {
          type: 'draw',
          x: p.x,
          y: p.y,
          points: [[0, 0]],
          color: color(),
          stroke: stroke()
        }
      : {
          type: tool,
          x: p.x,
          y: p.y,
          w: 0,
          h: 0,
          color: color()
        };

    drag = {
      start: p,
      preview: m
    };

    over.setPointerCapture(e.pointerId);

    paint();
  }
};

over.onpointermove = e => {
  if (!drag) return;

  const p = pos(e);
  const d = drag;

  if (d.index !== undefined) {
    const m = current().marks[d.index];

    m.x = d.original.x + p.x - d.start.x;
    m.y = d.original.y + p.y - d.start.y;

  } else if (d.preview.type === 'draw') {
    d.preview.points.push([
      p.x - d.start.x,
      p.y - d.start.y
    ]);

  } else {
    d.preview.x = Math.min(p.x, d.start.x);
    d.preview.y = Math.min(p.y, d.start.y);

    d.preview.w = Math.abs(p.x - d.start.x);
    d.preview.h = Math.abs(p.y - d.start.y);
  }

  paint();
};

over.onpointerup = over.onpointercancel = () => {
  if (!drag) return;

  if (drag.preview) {
    snapshot();

    current().marks.push(drag.preview);
  }

  drag = null;

  paint();
};

/* ==========================================
   DELETE ANNOTATION
========================================== */

$('deleteMark').onclick = () => {
  if (current() && selected >= 0) {
    snapshot();

    current().marks.splice(selected, 1);

    selected = -1;

    paint();
  }
};

/* ==========================================
   UNDO / REDO
========================================== */

$('undo').onclick = () => {
  if (!undo.length) return;

  redo.push(clone(pages));

  pages = undo.pop();

  index = Math.min(
    index,
    Math.max(0, pages.length - 1)
  );

  selected = -1;

  render();
};

$('redo').onclick = () => {
  if (!redo.length) return;

  undo.push(clone(pages));

  pages = redo.pop();

  index = Math.min(
    index,
    Math.max(0, pages.length - 1)
  );

  selected = -1;

  render();
};

/* ==========================================
   PAGE NAVIGATION
========================================== */

function changePage(n) {
  if (n < 0 || n >= pages.length) return;

  index = n;
  selected = -1;

  render();
}

$('prev').onclick = () => changePage(index - 1);
$('next').onclick = () => changePage(index + 1);

/* ==========================================
   ROTATION
========================================== */

$('rotate').onclick = () => {
  if (!current()) return;

  snapshot();

  current().rot = (current().rot + 90) % 360;

  selected = -1;

  render();
};

/* ==========================================
   REMOVE PAGE
========================================== */

$('remove').onclick = () => {
  if (!current()) return;

  if (!confirm('Delete this page?')) return;

  snapshot();

  pages.splice(index, 1);

  index = Math.max(
    0,
    Math.min(index, pages.length - 1)
  );

  selected = -1;

  render();
};

/* ==========================================
   REORDER PAGES
========================================== */

function move(n) {
  const j = index + n;

  if (j < 0 || j >= pages.length) return;

  snapshot();

  [pages[index], pages[j]] = [
    pages[j],
    pages[index]
  ];

  index = j;
  selected = -1;

  render();
}

$('up').onclick = () => move(-1);
$('down').onclick = () => move(1);

/* ==========================================
   ZOOM BUTTONS
========================================== */

$('minus').onclick = () => {
  zoom = Math.max(.4, zoom - .1);
  resize();
};

$('plus').onclick = () => {
  zoom = Math.min(2.5, zoom + .1);
  resize();
};

/* ==========================================
   PDF EXPORT
========================================== */


async function exportPDF(only = null) {
  if (!pages.length) return;

  status('Exporting…');

  try {
    const out = await PDFDocument.create();
    const cache = new Map();

    const fontCache = new Map();

    const indices = only === null
      ? pages.map((_, i) => i)
      : [only];

    function getStandardFontName(fontName) {
      const value = String(fontName || '').toLowerCase();

      if (value.includes('courier') || value.includes('mono')) {
        return StandardFonts.Courier;
      }

      if (value.includes('times') || value.includes('serif')) {
        return StandardFonts.TimesRoman;
      }

      return StandardFonts.Helvetica;
    }

    async function getFont(fontName) {
      const standardName = getStandardFontName(fontName);

      if (!fontCache.has(standardName)) {
        fontCache.set(
          standardName,
          await out.embedFont(standardName)
        );
      }

      return fontCache.get(standardName);
    }

    function parseHexColor(value) {
      const hex = String(value || '#000000')
        .replace('#', '');

      const normalized = hex.length === 3
        ? hex.split('').map(c => c + c).join('')
        : hex;

      const number = parseInt(normalized, 16);

      if (!Number.isFinite(number)) {
        return rgb(0, 0, 0);
      }

      return rgb(
        ((number >> 16) & 255) / 255,
        ((number >> 8) & 255) / 255,
        (number & 255) / 255
      );
    }

    for (const i of indices) {
      const p = pages[i];

      if (!cache.has(p.src)) {
        cache.set(
          p.src,
          await PDFDocument.load(
            from64(sources[p.src].bytes)
          )
        );
      }

      const sourceDoc = cache.get(p.src);

      const [copiedPage] = await out.copyPages(
        sourceDoc,
        [p.num - 1]
      );

      const outputPage = out.addPage(copiedPage);

      const pageWidth = outputPage.getWidth();
      const pageHeight = outputPage.getHeight();

      const hasMarks = (p.marks || []).length > 0;
      const editedKeys = Object.keys(p.textEdits || {})
        .filter(key => p.textEdits[key] !== undefined);

      const hasTextEdits = editedKeys.length > 0;

      const hasFreeText = (p.freeText || []).some(
        item => item.text && item.text.trim()
      );

      if (
        !hasMarks &&
        !hasTextEdits &&
        !hasFreeText
      ) {
        outputPage.setRotation(
          degrees(
            (outputPage.getRotation().angle + p.rot) % 360
          )
        );

        continue;
      }

      const sourcePage = await sources[p.src].doc.getPage(p.num);

      const viewport = sourcePage.getViewport({
        scale: 2,
        rotation: 0
      });

      const compatible =
        sourcePage.rotate === 0 &&
        p.rot === 0 &&
        Math.abs(viewport.width / 2 - pageWidth) < 1 &&
        Math.abs(viewport.height / 2 - pageHeight) < 1;

      if (!compatible) {
        throw new Error(
          `Page ${i + 1} has rotation or dimensions that this export mode cannot safely handle.`
        );
      }

      // Draw annotation marks.
      if (hasMarks) {
        const canvas = document.createElement('canvas');

        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);

        const overlayContext = canvas.getContext('2d');

        await preload(p);

        p.marks.forEach(mark => {
          drawMark(
            overlayContext,
            mark,
            canvas.width,
            canvas.height
          );
        });

        const image = await out.embedPng(
          canvas.toDataURL('image/png')
        );

        outputPage.drawImage(image, {
          x: 0,
          y: 0,
          width: pageWidth,
          height: pageHeight
        });
      }

      // Replace edited original PDF paragraphs.
      if (hasTextEdits) {
        const analysis = await getPdfAnalysis(p.src);

        const pageData = analysis.pages.find(
          page => page.pageNumber === p.num
        );

        if (!pageData) {
          throw new Error(
            `Could not find text coordinates for page ${i + 1}.`
          );
        }

        const scaleToPdfX = pageWidth / pageData.width;
        const scaleToPdfY = pageHeight / pageData.height;

        for (const key of editedKeys) {
          const text = String(p.textEdits[key] ?? '');
          const meta = p.textEditMeta?.[key];

          if (!meta) {
            throw new Error(
              `Missing text position data for ${key} on page ${i + 1}.`
            );
          }

          const x = meta.x * scaleToPdfX;
          const top = meta.y * scaleToPdfY;
          const width = meta.width * scaleToPdfX;
          const height = meta.height * scaleToPdfY;

          const fontSize = meta.fontSize * scaleToPdfY;

          // Cover the original text.
          outputPage.drawRectangle({
            x,
            y: pageHeight - top - height,
            width,
            height,
            color: rgb(1, 1, 1),
            borderWidth: 0
          });

          // Draw the replacement text.
          if (text.trim()) {
            const font = await getFont(meta.fontName);

            const lines = text.replace(/\r/g, '').split('\n');

            let currentTop = top;

            for (const line of lines) {
              if (line.length) {
                outputPage.drawText(line, {
                  x,
                  y: pageHeight - currentTop - fontSize,
                  size: fontSize,
                  font,
                  color: rgb(0, 0, 0),
                  maxWidth: width,
                  lineHeight: fontSize * 1.25
                });
              }

              currentTop += fontSize * 1.25;
            }
          }
        }
      }

      // Export text inserted into blank page areas.
      if (hasFreeText) {
        const scaleX = pageWidth / viewport.width;
        const scaleY = pageHeight / viewport.height;

        const font = await getFont('Arial');

        for (const item of p.freeText) {
          if (!item.text || !item.text.trim()) continue;

          const x = item.x * viewport.width * scaleX;
          const top = item.y * viewport.height * scaleY;
          const fontSize = (item.fontSize || 16) * scaleY;

          outputPage.drawText(item.text, {
            x,
            y: pageHeight - top - fontSize,
            size: fontSize,
            font,
            color: rgb(0, 0, 0),
            maxWidth: pageWidth - x
          });
        }
      }
    }

    const bytes = await out.save();

    const url = URL.createObjectURL(
      new Blob([bytes], {
        type: 'application/pdf'
      })
    );

    const a = document.createElement('a');

    a.href = url;

    a.download =
      (name.replace(/\.pdf$/i, '') || 'document') +
      (only === null
        ? '_edited'
        : `_page_${only + 1}`) +
      '.pdf';

    a.click();

    setTimeout(() => URL.revokeObjectURL(url), 30000);

    status('Exported');

  } catch (e) {
    console.error('PDF export failed:', e);

    status('Export failed: ' + e.message);

    alert('PDF export failed:\n\n' + e.message);
  }
}


$('export').onclick = () => exportPDF();

$('extract').onclick = () => {
  if (current()) {
    exportPDF(index);
  }
};

/* ==========================================
   INDEXEDDB STORAGE
========================================== */

function db() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('papercraft', 1);

    r.onupgradeneeded = () => {
      r.result.createObjectStore(
        'docs',
        { keyPath: 'id' }
      );
    };

    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function local(op, value) {
  const d = await db();

  return new Promise((resolve, reject) => {
    const tx = d.transaction(
      'docs',
      op === 'put' || op === 'delete'
        ? 'readwrite'
        : 'readonly'
    );

    const s = tx.objectStore('docs');

    const r = s[op](
      ...(value === undefined ? [] : [value])
    );

    let result;

    r.onsuccess = () => {
      result = r.result;
    };

    tx.oncomplete = () => {
      d.close();
      resolve(result);
    };

    tx.onerror = () => {
      d.close();
      reject(tx.error);
    };
  });
}

/* ==========================================
   SERVER STORAGE
========================================== */

async function api(path, method = 'GET', body) {
  const token = $('token').value;

  if (!token) {
    throw Error(
      'Enter the server storage token in Storage settings.'
    );
  }

  const r = await fetch('/api/docs' + path, {
    method,

    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json'
    },

    ...(body
      ? { body: JSON.stringify(body) }
      : {})
  });

  const data = await r.json();

  if (!r.ok) {
    throw Error(
      data.error || 'Server request failed'
    );
  }

  return data;
}

const server = () => $('storage').value === 'server';

async function save() {
  if (!pages.length) {
    status('Open a PDF first');
    return;
  }

  try {
    status('Saving…');

    const doc = {
      id,
      name,
      pages: clone(pages),
      sources: sources.map(s => s.bytes),
      updated: new Date().toISOString()
    };

    if (server()) {
      const { sources: src, ...rest } = doc;

      await api('/' + id, 'PUT', {
        ...rest,
        pdf: JSON.stringify(src)
      });

    } else {
      await local('put', doc);
    }

    status(
      'Saved ' +
      (server() ? 'to server' : 'in browser')
    );

  } catch (e) {
    status('Save failed: ' + e.message);
  }
}

$('save').onclick = save;

/* ==========================================
   RESTORE PROJECT
========================================== */

async function restore(d) {
  const src = d.sources || JSON.parse(d.pdf);

  const loaded = await Promise.all(
    src.map(async bytes => ({
      bytes,

      doc: await pdfjs.getDocument({
        data: from64(bytes)
      }).promise
    }))
  );

  sources = loaded;
  pages = clone(d.pages);

  pages.forEach(p => {
    p.marks ||= [];
    p.textEdits ||= {};
    p.freeText ||= [];
  });

  name = d.name;
  id = d.id;

  index = 0;
  selected = -1;

  undo = [];
  redo = [];

  pdfAnalysisCache.clear();

  $('modal').close();

  await render();
}

/* ==========================================
   PROJECT LIBRARY
========================================== */

$('library').onclick = async () => {
  const box = $('modalContent');

  box.replaceChildren();

  const title = document.createElement('h2');

  title.textContent = 'Project library';

  box.append(title);

  const desc = document.createElement('p');

  desc.textContent = server()
    ? 'Server storage'
    : 'This browser';

  box.append(desc);

  $('modal').showModal();

  try {
    const docs = server()
      ? await api('')
      : await local('getAll');

    if (!docs.length) {
      const p = document.createElement('p');

      p.textContent = 'No saved projects yet.';

      box.append(p);
    }

    for (const d of docs.sort(
      (a, b) =>
        (b.updated || '').localeCompare(a.updated || '')
    )) {
      const row = document.createElement('div');

      const b = document.createElement('button');
      const del = document.createElement('button');

      b.textContent =
        d.name +
        ' · ' +
        new Date(d.updated).toLocaleString();

      b.onclick = async () => {
        try {
          await restore(
            server()
              ? await api('/' + d.id)
              : d
          );
        } catch (e) {
          status(e.message);
        }
      };

      del.textContent = 'Delete saved project';

      del.onclick = async () => {
        if (!confirm('Delete saved project?')) return;

        try {
          if (server()) {
            await api('/' + d.id, 'DELETE');
          } else {
            await local('delete', d.id);
          }

          row.remove();

        } catch (e) {
          status(e.message);
        }
      };

      row.append(b, del);

      box.append(row);
    }

  } catch (e) {
    const p = document.createElement('p');

    p.textContent = e.message;

    box.append(p);
  }
};

$('close').onclick = () => $('modal').close();

/* ==========================================
   RIBBON NAVIGATION
========================================== */

document.querySelectorAll('[data-ribbon]').forEach(button => {
  button.onclick = () => {
    const selectedTab = button.dataset.ribbon;

    document.querySelectorAll('[data-ribbon]').forEach(b => {
      b.classList.toggle('active', b === button);
    });

    ['home', 'insert', 'layout', 'review'].forEach(tab => {
      const panel = $(
        'ribbon' +
        tab.charAt(0).toUpperCase() +
        tab.slice(1)
      );

      if (panel) {
        panel.hidden = tab !== selectedTab;
      }
    });
  };
});

/* ==========================================
   TEXT FORMATTING
========================================== */

$('wordFont').onchange = () => {
  hint('Font selected: ' + $('wordFont').value);
};

$('wordSize').onchange = () => {
  const value = Math.max(
    8,
    Math.min(150, +$('wordSize').value || 22)
  );

  $('wordSize').value = value;
  $('font').value = value;
};

$('wordColor').oninput = () => {
  $('color').value = $('wordColor').value;
};

$('color').oninput = () => {
  $('wordColor').value = $('color').value;
};

$('font').onchange = () => {
  $('wordSize').value = $('font').value;
};

[
  ['wordBold', 'bold'],
  ['wordItalic', 'italic'],
  ['wordUnderline', 'underline']
].forEach(([buttonId, key]) => {
  $(buttonId).onclick = () => {
    textStyle[key] = !textStyle[key];

    $(buttonId).classList.toggle(
      'active',
      textStyle[key]
    );

    hint(
      key.charAt(0).toUpperCase() +
      key.slice(1) +
      (
        textStyle[key]
          ? ' enabled for new text.'
          : ' disabled for new text.'
      )
    );
  };
});

/* ==========================================
   RIBBON SHORTCUTS
========================================== */

$('ribbonAddText').onclick = () => setTool('text');

$('ribbonAddImage').onclick = () => {
  setTool('image');
  $('imgFile').click();
};

$('ribbonHighlight').onclick = () => setTool('highlight');
$('ribbonDraw').onclick = () => setTool('draw');
$('ribbonCover').onclick = () => setTool('cover');

$('ribbonRotate').onclick = () => $('rotate').click();
$('ribbonPrev').onclick = () => $('prev').click();
$('ribbonNext').onclick = () => $('next').click();

$('ribbonZoomOut').onclick = () => $('minus').click();
$('ribbonZoomIn').onclick = () => $('plus').click();

$('undoRibbon').onclick = () => $('undo').click();
$('redoRibbon').onclick = () => $('redo').click();

$('ribbonSelect').onclick = () => setTool('select');

$('editPdfText').onclick = () => {
  setTool('replace');

  hint(
    'Click an existing text line to edit it. ' +
    'Changes are saved in the project, not yet written to the PDF.'
  );
};

/* ==========================================
   DRAG AND DROP
========================================== */

window.addEventListener('dragenter', e => {
  e.preventDefault();
});

window.addEventListener('dragover', e => {
  e.preventDefault();
});

window.addEventListener('drop', e => {
  e.preventDefault();

  const files = [...e.dataTransfer.files].filter(f =>
    f.type === 'application/pdf' ||
    f.name.toLowerCase().endsWith('.pdf')
  );

  if (files.length) {
    (async () => {
      for (let i = 0; i < files.length; i++) {
        await addPDF(files[i], i > 0);
      }
    })();
  }
});

/* ==========================================
   KEYBOARD SHORTCUTS
========================================== */

window.addEventListener('keydown', e => {
  if (
    e.target.matches('input,textarea,select') ||
    e.target.isContentEditable ||
    $('modal').open
  ) {
    return;
  }

  if (
    (e.ctrlKey || e.metaKey) &&
    e.key.toLowerCase() === 's'
  ) {
    e.preventDefault();
    save();
  }

  if (
    (e.ctrlKey || e.metaKey) &&
    e.key.toLowerCase() === 'z'
  ) {
    e.preventDefault();

    $(e.shiftKey ? 'redo' : 'undo').click();
  }

  if (e.key === 'Delete') {
    $('deleteMark').click();
  }

  if (e.key === 'ArrowRight') {
    changePage(index + 1);
  }

  if (e.key === 'ArrowLeft') {
    changePage(index - 1);
  }
});

/* ==========================================
   SETTINGS
========================================== */

$('settings').onclick = () => {
  document
    .querySelector('.inspector')
    .classList.toggle('show-settings');
};

/* ==========================================
   INITIALIZATION
========================================== */

buttons();
