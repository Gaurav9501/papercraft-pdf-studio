
/*
 * Papercraft PDF Studio
 * Editable PDF text layer.
 *
 * The original PDF remains the source document.
 * Edited paragraphs are covered on screen and their replacement
 * text is stored with its original PDF coordinates for export.
 */

function fontFamily(name) {
  const value = String(name || '').toLowerCase();

  if (value.includes('courier') || value.includes('mono')) {
    return 'Courier New';
  }

  if (value.includes('times') || value.includes('serif')) {
    return 'Times New Roman';
  }

  return 'Arial';
}

function groupIntoLines(items) {
  const groups = new Map();

  for (const item of items || []) {
    if (
      !item.text ||
      !Number.isFinite(item.x) ||
      !Number.isFinite(item.y) ||
      !Number.isFinite(item.width) ||
      !Number.isFinite(item.height)
    ) {
      continue;
    }

    if (item.rotation && Math.abs(item.rotation) > 0.5) {
      continue;
    }

    const font = item.fontName || 'Unknown';
    const size = Math.round(item.fontSize * 2) / 2;
    const baseline = Math.round(item.y / 3);
    const key = `${baseline}|${font}|${size}`;

    if (!groups.has(key)) {
      groups.set(key, []);
    }

    groups.get(key).push(item);
  }

  const lines = [];

  for (const lineItems of groups.values()) {
    lineItems.sort((a, b) => a.x - b.x);

    const first = lineItems[0];

    let text = '';
    let previous = null;

    for (const item of lineItems) {
      if (previous) {
        const gap = item.x - (previous.x + previous.width);
        const threshold = Math.max(1.2, item.fontSize * 0.22);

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

    const x = Math.min(...lineItems.map(i => i.x));
    const y = Math.min(...lineItems.map(i => i.y));
    const right = Math.max(...lineItems.map(i => i.x + i.width));
    const bottom = Math.max(...lineItems.map(i => i.y + i.height));

    lines.push({
      text,
      x,
      y,
      right,
      bottom,
      width: right - x,
      height: bottom - y,
      fontSize: first.fontSize,
      fontName: first.fontName || 'Unknown'
    });
  }

  return lines.sort((a, b) => {
    if (Math.abs(a.y - b.y) < 2) {
      return a.x - b.x;
    }

    return a.y - b.y;
  });
}

function groupIntoParagraphs(lines) {
  const paragraphs = [];

  for (const line of lines) {
    const previous = paragraphs[paragraphs.length - 1];

    if (!previous) {
      paragraphs.push({
        lines: [line],
        x: line.x,
        y: line.y,
        right: line.right,
        bottom: line.bottom,
        fontSize: line.fontSize,
        fontName: line.fontName
      });

      continue;
    }

    const previousLine =
      previous.lines[previous.lines.length - 1];

    const verticalGap = line.y - previousLine.y;

    const sameFont =
      previous.fontName === line.fontName &&
      Math.abs(previous.fontSize - line.fontSize) <= 1.5;

    const similarIndent =
      Math.abs(line.x - previous.x) <=
      Math.max(12, line.fontSize * 1.2);

    const normalLineSpacing =
      verticalGap > 0 &&
      verticalGap <= Math.max(
        line.fontSize * 1.9,
        previousLine.height * 2
      );

    if (sameFont && similarIndent && normalLineSpacing) {
      previous.lines.push(line);
      previous.right = Math.max(previous.right, line.right);
      previous.bottom = Math.max(previous.bottom, line.bottom);
    } else {
      paragraphs.push({
        lines: [line],
        x: line.x,
        y: line.y,
        right: line.right,
        bottom: line.bottom,
        fontSize: line.fontSize,
        fontName: line.fontName
      });
    }
  }

  return paragraphs;
}

function paragraphText(paragraph) {
  return paragraph.lines
    .map(line => line.text.trim())
    .filter(Boolean)
    .reduce((result, line) => {
      if (!result) return line;

      return result.endsWith('-')
        ? result + line
        : result + ' ' + line;
    }, '');
}

function updateEditMetadata(editor, pageState, key, scaleX, scaleY) {
  pageState.textEditMeta ||= {};

  const originalHeight =
    Number(editor.dataset.originalHeight) || 0;

  const actualHeight = Math.max(
    originalHeight,
    editor.scrollHeight
  );

  pageState.textEditMeta[key] = {
    x: parseFloat(editor.style.left) / scaleX,
    y: parseFloat(editor.style.top) / scaleY,
    width: editor.clientWidth / scaleX,
    height: actualHeight / scaleY,
    fontSize: Number(editor.dataset.pdfFontSize),
    fontName: editor.dataset.pdfFontName || 'Unknown',
    background: '#ffffff'
  };
}

function reflowEditors(editors, pageState, scaleX, scaleY) {
  let verticalOffset = 0;

  for (const editor of editors) {
    const originalTop = Number(editor.dataset.originalTop);
    const originalHeight = Number(editor.dataset.originalHeight);

    editor.style.top =
      `${originalTop + verticalOffset}px`;

    const actualHeight = Math.max(
      originalHeight,
      editor.scrollHeight
    );

    editor.style.height = `${actualHeight}px`;

    verticalOffset += actualHeight - originalHeight;

    updateEditMetadata(
      editor,
      pageState,
      editor.dataset.editKey,
      scaleX,
      scaleY
    );
  }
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
    status('Text editing is unavailable on rotated pages.');
    return;
  }

  status('Analyzing PDF text…');

  const analysis = await getPdfAnalysis(pageState.src);

  if (seq !== getRenderId()) return;

  const pageData = analysis.pages.find(
    page => page.pageNumber === pageState.num
  );

  if (!pageData) {
    throw new Error('Could not find PDF page text data.');
  }

  const scaleX = base.width / pageData.width;
  const scaleY = base.height / pageData.height;

  if (
    !Number.isFinite(scaleX) ||
    !Number.isFinite(scaleY) ||
    scaleX <= 0 ||
    scaleY <= 0
  ) {
    throw new Error('Invalid PDF page dimensions.');
  }

  const lines = groupIntoLines(pageData.items);
  const paragraphs = groupIntoParagraphs(lines);

  pageState.textEdits ||= {};
  pageState.textEditMeta ||= {};

  const editors = [];

  paragraphs.forEach((paragraph, index) => {
    const originalText = paragraphText(paragraph);

    if (!originalText) return;

    const key = `paragraph-${index}`;

    const fontSize = paragraph.fontSize * scaleY;
    const font = fontFamily(paragraph.fontName);

    const originalHeight = Math.max(
      paragraph.bottom - paragraph.y,
      paragraph.fontSize * 1.3
    ) * scaleY;

    const width = Math.max(
      paragraph.right - paragraph.x,
      paragraph.fontSize * 2
    ) * scaleX;

    const editor = document.createElement('div');

    editor.className = 'pdf-editable-paragraph';

    editor.dataset.editKey = key;
    editor.dataset.originalText = originalText;
    editor.dataset.originalTop = String(paragraph.y * scaleY);
    editor.dataset.originalHeight = String(originalHeight);
    editor.dataset.pdfFontSize = String(paragraph.fontSize);
    editor.dataset.pdfFontName = paragraph.fontName || 'Unknown';

    editor.contentEditable = 'true';
    editor.spellcheck = false;

    Object.assign(editor.style, {
      position: 'absolute',
      boxSizing: 'border-box',
      left: `${paragraph.x * scaleX}px`,
      top: `${paragraph.y * scaleY}px`,
      width: `${width}px`,
      minHeight: `${originalHeight}px`,
      height: `${originalHeight}px`,
      padding: '0',
      margin: '0',
      border: 'none',
      outline: 'none',
      fontFamily: font,
      fontSize: `${fontSize}px`,
      lineHeight: `${fontSize * 1.25}px`,
      color: '#000000',
      backgroundColor: '#ffffff',
      whiteSpace: 'pre-wrap',
      overflowWrap: 'break-word',
      wordBreak: 'normal',
      cursor: 'text',
      pointerEvents: 'auto',
      zIndex: '5'
    });

    editor.textContent =
      pageState.textEdits[key] ?? originalText;

    let captured = false;

    editor.addEventListener('pointerdown', event => {
      event.stopPropagation();
    });

    editor.addEventListener('click', event => {
      event.stopPropagation();
    });

    editor.addEventListener('focus', () => {
      if (captured) return;

      captured = true;
      snapshot();

      status('Editing PDF paragraph…');
    });

    editor.addEventListener('input', () => {
      pageState.textEdits[key] =
        editor.innerText.replace(/\r/g, '');

      reflowEditors(
        editors,
        pageState,
        scaleX,
        scaleY
      );

      status('Text changed — pending PDF export');
    });

    editor.addEventListener('blur', () => {
      captured = false;
      status('Text edit retained in project');
    });

    editor.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();

        editor.textContent = editor.dataset.originalText;

        delete pageState.textEdits[key];
        delete pageState.textEditMeta[key];

        reflowEditors(
          editors,
          pageState,
          scaleX,
          scaleY
        );

        editor.blur();
      }
    });

    layer.appendChild(editor);
    editors.push(editor);

    // Store original PDF coordinates, even before the first edit.
    updateEditMetadata(
      editor,
      pageState,
      key,
      scaleX,
      scaleY
    );
  });

  reflowEditors(
    editors,
    pageState,
    scaleX,
    scaleY
  );

  if (seq === getRenderId()) {
    status(`${editors.length} editable text paragraphs loaded`);
  }
}
