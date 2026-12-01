// Deck shortcuts are local to this page. Focused controls keep native activation.
(() => {
  const help = document.getElementById('shortcutHelp');
  const summary = help.querySelector('summary');
  const bindings = new Map([
    [' ', 'playPause'], ['i', 'btnSetStart'], ['o', 'btnSetEnd'], ['r', 'reloop']
  ]);

  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.repeat ||
        event.ctrlKey || event.metaKey || event.altKey) return;
    const target = event.target;
    if (target.closest?.('input, textarea, select, [contenteditable]')) return;

    const key = event.key.toLowerCase();
    if (key === '?' || (key === 'escape' && help.open)) {
      event.preventDefault();
      help.open = key === '?' && !help.open;
      summary.focus();
      return;
    }
    if (key === ' ' && target.closest?.('button, a, summary, [role="slider"]')) return;
    const action = /^[1-9]$/.test(key)
      ? document.getElementById('cutList').children[Number(key) - 1]
      : document.getElementById(bindings.get(key) || '');
    if (action && !action.matches(':disabled')) {
      event.preventDefault();
      action.click();
    }
  });
})();
