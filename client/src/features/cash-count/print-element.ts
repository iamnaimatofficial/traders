/**
 * Prints one part of the page, looking exactly as it does on screen.
 *
 * A copy goes into a hidden frame with the page's own styles, and the frame is printed.
 * Printing the page itself would bring the screen behind the dialog with it.
 */
export async function printElement(element: HTMLElement, title: string): Promise<void> {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.append(frame);

  try {
    const inner = frame.contentDocument!;
    const target = frame.contentWindow!;
    inner.title = title;

    const sheets = [...document.querySelectorAll('link[rel="stylesheet"], style')].map(
      (node) => inner.importNode(node, true) as HTMLElement,
    );
    const loaded = sheets
      .filter((node) => node.tagName === 'LINK')
      .map((node) => new Promise((resolve) => ['load', 'error'].forEach((name) => node.addEventListener(name, resolve))));
    inner.head.append(...sheets);

    const copy = inner.importNode(element, true);
    copy.style.boxShadow = 'none';
    inner.body.style.background = 'white';
    inner.body.append(copy);

    await Promise.all(loaded);
    await inner.fonts?.ready;

    // The frame has to outlive the print window, which some browsers open without waiting.
    target.addEventListener('afterprint', () => frame.remove());
    target.focus();
    target.print();
  } catch (error) {
    frame.remove();
    throw error;
  }
}
