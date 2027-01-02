
export function enablePageCursor({
  layer,
  pageState,
  base,
  snapshot,
  status
}) {
  if (!layer || !base) return;

  layer.style.pointerEvents = 'auto';
  layer.style.cursor = 'text';

  pageState.freeText ||= [];

  function createEditor(item) {
    const editor = document.createElement('div');

    editor.className = 'free-text-editor';
    editor.contentEditable = 'true';
    editor.spellcheck = false;
    editor.setAttribute('role', 'textbox');
    editor.setAttribute('aria-label', 'PDF text editor');

    editor.style.position = 'absolute';
    editor.style.left = `${item.x * base.width}px`;
    editor.style.top = `${item.y * base.height}px`;
    editor.style.width = `${Math.max(
      40,
      base.width - item.x * base.width - 20
    )}px`;
    editor.style.minHeight = '22px';
    editor.style.fontSize = `${item.fontSize || 16}px`;
    editor.style.fontFamily = 'Arial, sans-serif';
    editor.style.color = '#000';
    editor.style.background = 'transparent';
    editor.style.whiteSpace = 'pre-wrap';
    editor.style.overflowWrap = 'break-word';
    editor.style.pointerEvents = 'auto';
    editor.style.cursor = 'text';
    editor.style.zIndex = '10';

    editor.textContent = item.text || '';

    let captured = false;

    editor.addEventListener('pointerdown', event => {
      event.stopPropagation();
    });

    editor.addEventListener('click', event => {
      event.stopPropagation();
    });

    editor.addEventListener('focus', () => {
      if (!captured) {
        snapshot();
        captured = true;
      }

      status('Editing text...');
    });

    editor.addEventListener('input', () => {
      item.text = editor.innerText.replace(/\r/g, '');
      status('Text changed — pending export');
    });

    editor.addEventListener('blur', () => {
      captured = false;
    });

    layer.appendChild(editor);

    return editor;
  }

  // Restore previously added text.
  pageState.freeText.forEach(createEditor);

  // Remove any previous click handler before installing a new one.
  layer.onpointerdown = event => {
    // Only create text when clicking an empty part of the page.
    if (event.target !== layer) return;

    event.preventDefault();
    event.stopPropagation();

    const rect = layer.getBoundingClientRect();

    if (!rect.width || !rect.height) return;

    const x = (event.clientX - rect.left) / rect.width;
    const y = (event.clientY - rect.top) / rect.height;

    const item = {
      id: crypto.randomUUID(),
      x,
      y,
      fontSize: 16,
      text: ''
    };

    snapshot();

    pageState.freeText.push(item);

    const editor = createEditor(item);

    editor.focus();

    const selection = window.getSelection();
    const range = document.createRange();

    range.selectNodeContents(editor);
    range.collapse(false);

    selection.removeAllRanges();
    selection.addRange(range);

    status('Start typing...');
  };
}
