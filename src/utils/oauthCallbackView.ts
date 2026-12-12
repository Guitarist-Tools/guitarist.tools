/**
 * Renders the standalone TONE3000 Web OAuth completion view inside semantic `<main>` + `<h1>` landmarks.
 */
export function renderOAuthCompleteView(rootEl: HTMLElement): void {
  const doc = rootEl.ownerDocument;
  const main = doc.createElement('main');
  main.style.padding = '2rem';
  main.style.fontFamily = 'system-ui, sans-serif';

  const heading = doc.createElement('h1');
  heading.textContent = 'TONE3000 Authentication';

  const msg = doc.createElement('p');
  msg.textContent = 'TONE3000 authentication complete. You may close this window.';

  main.append(heading, msg);
  rootEl.replaceChildren(main);
}
