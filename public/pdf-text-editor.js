
/*
 * Papercraft PDF Studio
 * Position-preserving PDF text editor.
 *
 * The original PDF canvas remains visible until text is modified.
 * Each editable line retains its original PDF coordinates.
 * No paragraph merging and no automatic vertical reflow.
 */

function fontFamily(name) {
  const value = String(name || '').toLowerCase();

  if (/courier|mono/.test(value)) {
    return '"Courier New", monospace';
  }

  if (/times|serif|garamond|cambria|georgia/.test(value)) {
    return '"Times New Roman", serif';
  }

  return 'Arial, sans-serif';
}

function fontWeight(name) {
  return /bold|black|heavy|demi|semibold/i.test(
    String(name || '')
  ) ? '700' : '400';
}

function fontStyle(name) {
  return /italic|oblique/i.test(
    String(name || '')
  ) ? 'italic' : 'normal';
}

/*
 * Group individual PDF text items into visual lines.
 * Do not combine separate lines into paragraphs.
 */
function groupIntoLines(items) {
  const valid = (items || [])
    .filter(item =>
      typeof item.text === 'string' &&
      item.text.length > 0 &&
      Number.isFinite(item.x) &&
      Number.isFinite(item.y) &&
      Number.isFinite(item.width) &&
      Number.isFinite(item.height) &&
      Number.isFinite(item.fontSize) &&
      !(Number.isFinite(item.rotation) &&
        Math.abs(item.rotation) > 0.5)
    )
    .slice()
    .sort((a, b) => {
      const difference = a.y - b.y;

      return Math.abs(difference) > 2
        ? difference
        : a.x - b.x;
    });

  const lines = [];

  for (const item of valid) {
    const font = item.fontName || 'Unknown';
    const size = item.fontSize;

    const tolerance = Math.max(1.5, size * 0.18);

    let line = lines.find(candidate =>
      candidate.fontName === font &&
      Math.abs(candidate.fontSize - size) <=
        Math.max(0.5, size * 0.04) &&
      Math.abs(
        candidate.baseline - (item.y + item.height)
      ) <= tolerance
    );

    if (!line) {
      line = {
        items: [],
        fontName: font,
        fontSize: size,
        baseline: item.y + item.height
      };

      lines.push(line);
    }

    line.items.push(item);
  }

  return lines.map(line => {
    line.items.sort((a, b) => a.x - b.x);

    let text = '';
    let previous = null;

    for (const item of line.items) {
      if (previous) {
        const gap =
          item.x - (previous.x + previous.width);

        const threshold = Math.max(
          1,
          line.fontSize * 0.20
        );

        if (
          gap > threshold &&
          !text.endsWith(' ') &&
          !item.text.startsWith(' ')
        ) {
          text += ' ';
        }
      }

      text += item.text;
      previous = item;
    }

    const left = Math.min(
      ...line.items.map(item => item.x)
    );

    const top = Math.min(
      ...line.items.map(item => item.y)
    );

    const right = Math.max(
      ...line.items.map(item => item.x + item.width)
    );

    const bottom = Math.max(
      ...line.items.map(item => item.y + item.height)
    );

    return {
      text,
      x: left,
      y: top,
      width: right - left,
      height: bottom - top,
      fontSize: line.fontSize,
      fontName: line.fontName,
      baseline: line.baseline
    };
  })
  .filter(line => line.text.length > 0)
  .sort((a, b) => a.y - b.y || a.x - b.x);
}

/*
 * Preserve original PDF coordinates in project state.
 */
function storeMeta(editor, pageState, key) {
  pageState.textEditMeta ||= {};

  pageState.textEditMeta[key] = {
    x: Number(editor.dataset.pdfX),
    y: Number(editor.dataset.pdfY),
    width: Number(editor.dataset.pdfWidth),
    height: Number(editor.dataset.pdfHeight),
    fontSize: Number(editor.dataset.pdfFontSize),
    fontName: editor.dataset.pdfFontName || 'Unknown'
  };
}

export async function renderEditablePdfText({
  pageState,
  viewport,
  seq,
  getRenderId,
  base,
  layer,
  getPdfAnalysis,
  snapshot,
  status
}) {
  layer.replaceChildren();

  layer.style.width = `${base.width}px`;
  layer.style.height = `${base.height}px`;
  layer.style.pointerEvents = 'auto';

  if (
    pageState.rot !== 0 ||
    viewport.rotation % 360 !== 0
  ) {
    status(
      'Text editing is unavailable on rotated pages.'
    );
    return;
  }

  status('Analyzing PDF text…');

  const analysis = await getPdfAnalysis(pageState.src);

  if (seq !== getRenderId()) return;

  const pageData = analysis.pages.find(
    page => page.pageNumber === pageState.num
  );

  if (!pageData) {
    throw new Error(
      'Could not find PDF page text data.'
    );
  }

  const scaleX = base.width / pageData.width;
  const scaleY = base.height / pageData.height;

  if (
    !Number.isFinite(scaleX) ||
    !Number.isFinite(scaleY) ||
    scaleX <= 0 ||
    scaleY <= 0
  ) {
    throw new Error(
      'Invalid PDF page dimensions.'
    );
  }

  const lines = groupIntoLines(pageData.items);

  pageState.textEdits ||= {};
  pageState.textEditMeta ||= {};

  lines.forEach((line, index) => {
    const key = `line-${index}`;

    const fontSize = line.fontSize * scaleY;

    const left = line.x * scaleX;
    const top = line.y * scaleY;

    const width = Math.max(
      line.width * scaleX,
      fontSize * 2
    );

    const height = Math.max(
      line.height * scaleY,
      fontSize * 1.15
    );

    const editor = document.createElement('div');

    editor.className = 'pdf-editable-paragraph';

    editor.dataset.editKey = key;
    editor.dataset.originalText = line.text;

    editor.dataset.pdfX = String(line.x);
    editor.dataset.pdfY = String(line.y);
    editor.dataset.pdfWidth = String(line.width);
    editor.dataset.pdfHeight = String(line.height);

    editor.dataset.pdfFontSize = String(line.fontSize);
    editor.dataset.pdfFontName =
      line.fontName || 'Unknown';

    editor.contentEditable = 'true';
    editor.spellcheck = false;

    editor.setAttribute('role', 'textbox');

    editor.setAttribute(
      'aria-label',
      `Edit PDF text line ${index + 1}`
    );

    Object.assign(editor.style, {
      position: 'absolute',
      boxSizing: 'border-box',

      left: `${left}px`,
      top: `${top}px`,

      width: `${width}px`,
      minHeight: `${height}px`,
      height: `${height}px`,

      padding: '0',
      margin: '0',

      border: '1px solid transparent',
      outline: 'none',

      fontFamily: fontFamily(line.fontName),
      fontSize: `${fontSize}px`,
      fontWeight: fontWeight(line.fontName),
      fontStyle: fontStyle(line.fontName),

      lineHeight: `${Math.max(height, fontSize)}px`,

      letterSpacing: 'normal',

      color: 'transparent',
      backgroundColor: 'transparent',

      caretColor: '#2563eb',

      whiteSpace: 'pre',
      overflow: 'visible',
      overflowWrap: 'normal',
      wordBreak: 'normal',

      cursor: 'text',
      pointerEvents: 'auto',
      userSelect: 'text',

      zIndex: '5'
    });

    const savedText = pageState.textEdits[key];

    editor.textContent =
      savedText === undefined
        ? line.text
        : savedText;

    let hasSnapshot = false;

    editor.addEventListener('pointerdown', event => {
      event.stopPropagation();
    });

    editor.addEventListener('click', event => {
      event.stopPropagation();
    });

    editor.addEventListener('focus', () => {
      if (!hasSnapshot) {
        snapshot();
        hasSnapshot = true;
      }

      /*
       * Important:
       * Do not paint a white background on focus.
       * The original PDF remains visible.
       */
      status(
        'Text selected — type to replace or edit this line.'
      );
    });

    editor.addEventListener('input', () => {
      const value = editor.innerText
        .replace(/\r/g, '')
        .replace(/\n$/, '');

      if (value === line.text) {
        delete pageState.textEdits[key];
        delete pageState.textEditMeta[key];

        editor.style.color = 'transparent';
        editor.style.backgroundColor = 'transparent';

      } else {
        pageState.textEdits[key] = value;

        /*
         * Only modified lines receive an overlay.
         */
        editor.style.color = '#000000';
        editor.style.backgroundColor = '#ffffff';

        editor.style.whiteSpace = 'pre';
        editor.style.overflow = 'visible';

        storeMeta(editor, pageState, key);
      }

      status(
        'Text changed — pending PDF export'
      );
    });

    editor.addEventListener('blur', () => {
      hasSnapshot = false;
      status('Text edit retained in project');
    });

    editor.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();

        editor.textContent = line.text;

        delete pageState.textEdits[key];
        delete pageState.textEditMeta[key];

        editor.style.color = 'transparent';
        editor.style.backgroundColor = 'transparent';

        editor.blur();
      }
    });

    if (
      savedText !== undefined &&
      savedText !== line.text
    ) {
      editor.style.color = '#000000';
      editor.style.backgroundColor = '#ffffff';

      storeMeta(editor, pageState, key);
    }

    layer.appendChild(editor);
  });

  if (seq === getRenderId()) {
    status(
      `${lines.length} position-preserving text lines loaded`
    );
  }
}
