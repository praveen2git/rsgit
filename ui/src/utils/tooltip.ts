/**
 * One hover listener gives a native tooltip to every icon-only control (its aria-label)
 * and every cut-off text (its full text). An explicit `title` always wins.
 */
export function installAutoTooltips(): void {
  document.addEventListener("mouseover", (e) => {
    if (!(e.target instanceof Element)) return;
    const owner = e.target.closest<HTMLElement | SVGElement>("[title]");
    if (owner && !owner.hasAttribute("data-auto-title")) return;

    const control = e.target.closest<HTMLElement>("button, a, select, input, [role=button], [role=tab]");
    const label = control?.getAttribute("aria-label");
    if (control && label && !control.innerText?.trim()) setAutoTitle(control, label);

    for (let el: Element | null = e.target; el instanceof HTMLElement; el = el.parentElement) {
      const cut = el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === "ellipsis";
      if (cut) setAutoTitle(el, el.innerText.trim());
      else if (el !== control && el.hasAttribute("data-auto-title")) el.removeAttribute("title");
      if (cut || el === control) break;
    }
  });
}

function setAutoTitle(el: HTMLElement, text: string): void {
  if (!text) return;
  el.title = text;
  el.setAttribute("data-auto-title", "");
}
