/** Short, polite status messages at the top of the screen. */
export function toast(message, { timeout = 2800 } = {}) {
  const region = document.getElementById('toasts');
  if (!region) return;
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  region.append(el);
  while (region.children.length > 3) region.firstElementChild.remove();
  setTimeout(() => {
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 450);
  }, timeout);
}
