// The only custom page in the app: UI Kit cannot start a file download, an embedded page can.
// Built into static/download/download.js with `npm run build`.
import { invoke, view } from '@forge/bridge';

view.theme.enable().catch(() => {});
const status = document.getElementById('status');
const buttons = [...document.querySelectorAll('button')];

async function download(kind) {
  buttons.forEach((b) => { b.disabled = true; });
  status.textContent = 'Creating the PDF...';
  try {
    const file = await invoke('pdf', { kind });
    if (file.error) throw new Error(file.error);
    const bytes = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: file.name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    status.textContent = `${file.name} downloaded.`;
  } catch (e) {
    status.textContent = 'The PDF could not be created. Try again.';
  } finally { buttons.forEach((b) => { b.disabled = false; }); }
}
buttons.forEach((b) => b.addEventListener('click', () => download(b.dataset.kind)));
