/** Getting files out of the browser: downloads on desktop, the share sheet on phones. */

/** Touch-first devices get the share sheet (it is how you reach "Save to Photos"). */
export const prefersShareSheet = () =>
  globalThis.matchMedia?.('(pointer: coarse)').matches ?? false;

export function canShareFile(file) {
  try {
    return Boolean(navigator.canShare?.({ files: [file] }));
  } catch {
    return false;
  }
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Must be called from a user gesture (a click). */
export async function shareFile(file, title = 'Sloppy Donut') {
  await navigator.share({ files: [file], title });
}

/** `20261208-174233`, for file names. */
export function timestamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-` +
    `${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`
  );
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}
