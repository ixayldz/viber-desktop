// Menus above the message box keep the focus in the box, so its keys move through them.
// Returns true when the key was used.
export function chooseWithKeys(menu: HTMLElement | null, key: string, text: string) {
  const choices = [...(menu?.querySelectorAll<HTMLElement>('[data-choice]') ?? [])];
  if (!choices.length) return false;
  const at = choices.findIndex((c) => c.dataset.active !== undefined);
  if (key === 'ArrowDown' || key === 'ArrowUp') {
    const step = key === 'ArrowDown' ? 1 : -1;
    const next = at < 0 ? (step > 0 ? 0 : choices.length - 1) : at + step;
    if (at >= 0) delete choices[at]?.dataset.active;
    const choice = choices[(next + choices.length) % choices.length];
    if (choice) choice.dataset.active = '';
    choice?.scrollIntoView({ block: 'nearest' });
    return true;
  }
  if (key !== 'Tab' && key !== 'Enter') return false;
  // Enter completes a half-written command. A complete one is sent, and so is ordinary text.
  const partial = text.startsWith('/') && !choices.some((c) => c.dataset.choice === text);
  const choice = choices[at] ?? (key === 'Tab' || partial ? choices[0] : undefined);
  choice?.click();
  return choice !== undefined;
}
