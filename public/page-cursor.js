export function enablePageCursor({
  layer,
  pageState,
  base,
  snapshot,
  status
}) {
  layer.style.pointerEvents = 'auto';
  layer.style.cursor = 'text';

  pageState.freeText ||= [];

  function createEditor(item) {
    const editor = document.createElement('div');

    editor.className = 'free-text-editor';
    editor.contentEditable = 'true';
    editor.spellcheck = false;

    editor.style.left = `${item.x * base.width}px`;
    editor.style.top = `${item.y * base.height}px`;

    editor.style.fontSize = `${item.fontSize}px`;
    editor.style.fontFamily = 'Arial, sans-serif';

    editor.style.width =
      `${Math.max(40, base.width - item.x * base.width - 20)}px`;

    editor.textContent = item.text;

    let changed = false;

    editor.addEventListener('pointerdown', e => {
      e.stopPropagation();
    });

    editor.addEventListener('click', e => {
      e.stopPropagation();
    });

    editor.addEventListener('beforeinput', () => {
      if (!changed) {
        snapshot();
        changed = true;
      }
    });

    editor.addEventListener('input', () => {
      item.text = editor.innerText.replace(/\r/g, '');

      status('Text changed');
    });

    editor.addEventListener('blur', () => {
      changed = false;
    });

    layer.appendChild(editor);

    return editor;
  }

  // Restore previously typed text.
  pageState.freeText.forEach(createEditor);

  // Click anywhere on the page.
  layer.onclick = e => {
    if (e.target !== layer) return;

    const rect = layer.getBoundingClientRect();

    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;

    snapshot();

    const item = {
      id: crypto.randomUUID(),
      x,
      y,
      fontSize: 16,
      text: ''
    };

    pageState.freeText.push(item);

    const editor = createEditor(item);

    editor.focus();

    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);

    const selection = window.getSelection();

    selection.removeAllRanges();
    selection.addRange(range);

    status('Start typing...');
  };
}