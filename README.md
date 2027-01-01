# Papercraft PDF Studio

A browser-based PDF workspace with a responsive interface, PDF.js rendering and pdf-lib export. Open or drop PDFs, append files, reorder, rotate, delete and extract pages. Add text, images, highlights, freehand marks and whiteout; select and move annotations, undo and redo. Replace text uses a white cover plus new text, not native PDF text editing. Whiteout is **not secure redaction**. Edited pages are rasterized at 144 dpi on export; unannotated pages retain their original PDF content. Rasterization can remove searchable text and accessibility on edited pages. Password-protected PDFs are not supported.

## Run

Requires Node.js 20+ and an internet connection (PDF.js and pdf-lib are loaded from jsDelivr).

```sh
npm install
npm start
```

Open http://localhost:3000. Local projects are saved in IndexedDB on the current browser and may be lost if browser data is cleared.

## Server storage

Set `STORAGE_TOKEN` to a long random secret before starting the server. In the Storage panel select Server storage and enter the same token. Server projects are stored in `DATA_DIR` (default `./data`); mount a persistent volume for deployment. The token is a shared credential, not per-user authentication. Use HTTPS and restrict access; do not expose this development server publicly without appropriate authentication, rate limiting, backups and operational controls. Server storage is disabled by default. `PORT` defaults to 3000. The token is kept only in the current page's memory.

```sh
STORAGE_TOKEN='replace-with-a-long-random-secret' DATA_DIR=./data npm start
```

Windows PowerShell: `$env:STORAGE_TOKEN='your-secret'; npm start`.

Keyboard shortcuts: Ctrl/Cmd+S save, Ctrl/Cmd+Z undo, Ctrl/Cmd+Shift+Z redo, Delete remove selected annotation, arrow keys change pages.
