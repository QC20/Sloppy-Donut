/**
 * The result card shown after a capture or export: a preview, the file size and ways
 * to keep it. Desktop browsers also download straight away; touch devices get a Save
 * button that opens the share sheet (which is how files reach the Photos app).
 */
import {
  canShareFile,
  downloadBlob,
  formatBytes,
  prefersShareSheet,
  shareFile,
} from '../capture/deliver.js';
import { toast } from './toast.js';

let current = null;

function button(label, onClick, primary = false) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `btn btn--small${primary ? ' btn--primary' : ''}`;
  b.textContent = label;
  b.addEventListener('click', onClick);
  return b;
}

/**
 * @param {{ blob: Blob, filename: string, kind: 'image' | 'video', detail: string }} result
 */
export function presentFile({ blob, filename, kind, detail }) {
  closeTray();
  const tray = document.getElementById('tray');
  const file = new File([blob], filename, { type: blob.type });
  const url = URL.createObjectURL(blob);
  const touch = prefersShareSheet();
  const shareable = touch && canShareFile(file);
  if (!touch) downloadBlob(blob, filename);

  let thumb;
  if (kind === 'video') {
    thumb = document.createElement('video');
    thumb.muted = true;
    thumb.loop = true;
    thumb.autoplay = true;
    thumb.playsInline = true;
    thumb.setAttribute('muted', '');
    thumb.setAttribute('playsinline', '');
  } else {
    thumb = document.createElement('img');
    thumb.alt = '';
  }
  thumb.className = 'tray__thumb';
  thumb.src = url;

  const name = document.createElement('div');
  name.className = 'tray__name';
  name.textContent = filename;
  name.title = filename;

  const meta = document.createElement('div');
  meta.className = 'tray__meta';
  meta.textContent = `${detail} · ${formatBytes(blob.size)}${touch ? '' : ' · downloaded'}`;

  const actions = document.createElement('div');
  actions.className = 'row';
  if (shareable) {
    actions.append(
      button(
        kind === 'video' ? 'Save video…' : 'Save image…',
        () => {
          shareFile(file).catch((err) => {
            if (err?.name !== 'AbortError') toast('Sharing failed — try Download instead');
          });
        },
        true,
      ),
    );
  }
  actions.append(
    button(touch ? 'Download' : 'Download again', () => downloadBlob(blob, filename)),
    button('Close', closeTray),
  );

  const info = document.createElement('div');
  info.className = 'tray__info';
  info.append(name, meta, actions);
  tray.replaceChildren(thumb, info);
  tray.hidden = false;

  current = { url, timer: touch ? null : setTimeout(closeTray, 15000) };
}

export function closeTray() {
  if (!current) return;
  const tray = document.getElementById('tray');
  clearTimeout(current.timer);
  tray.hidden = true;
  tray.replaceChildren();
  URL.revokeObjectURL(current.url);
  current = null;
}
