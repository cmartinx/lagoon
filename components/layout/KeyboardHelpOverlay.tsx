'use client';

interface KeyboardHelpOverlayProps {
  open: boolean;
  onClose: () => void;
}

const shortcuts = [
  'ENTER / SPACE : Enter dashboard from globe',
  'G : Toggle globe mode',
  '/ : Unified search panel',
  'N : News panel',
  'K : Camera browser (← → to step through feeds)',
  'Shift+K : Camera wall for the current area',
  'T : Trade lanes, benchmarks and chokepoints',
  'I : Impact: situations with markets, headlines and live video',
  'Alt/Option+1-9 : Jump to a saved view',
  'C : Canary Grid expand/collapse',
  'O : Operational picture (map center)',
  '1-6 : Open/close layer categories',
  'Shift+1-6 : Toggle all layers in category',
  'W : Weather radar',
  'Q : Air quality layer',
  'R : Force refresh data',
  'S : Create share snapshot URL',
  'F : Toggle fullscreen',
  'V : Cycle view modes',
  'Shift+V : Reset normal view',
  'Shift+G : Toggle tactical grid',
  'Esc : Close panel / dismiss overlay',
  '? : Toggle this help',
];

export function KeyboardHelpOverlay({ open, onClose }: KeyboardHelpOverlayProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[550] bg-black/60" onClick={onClose}>
      <div
        className="panel mx-auto mt-20 w-[min(620px,92vw)] border border-emerald-500/25 p-4"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h3 className="data-font text-xs uppercase tracking-widest text-emerald-300">Keyboard Shortcuts</h3>
          <button
            type="button"
            onClick={onClose}
            className="border border-white/10 px-2 py-1 text-[10px] uppercase tracking-wide text-text-secondary"
          >
            Close
          </button>
        </div>

        <div className="grid gap-1 text-xs text-text-secondary">
          {shortcuts.map((shortcut) => (
            <div key={shortcut} className="border border-white/10 bg-black/20 px-2 py-1.5">
              {shortcut}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
