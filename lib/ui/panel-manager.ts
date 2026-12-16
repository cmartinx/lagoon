export type PanelType = 'news' | 'ops-picture' | 'intel-file' | 'settings' | 'search' | 'cameras' | 'trade' | 'impact' | null;

type Listener = (panel: PanelType) => void;

class PanelManager {
  private activePanel: PanelType = null;
  private listeners = new Set<Listener>();

  // Opens a panel without the toggle behaviour of open(): calling it twice keeps the panel open.
  show(panel: Exclude<PanelType, null>) {
    if (this.activePanel === panel) return;
    this.activePanel = panel;
    this.notify();
  }

  open(panel: Exclude<PanelType, null>) {
    if (this.activePanel === panel) {
      this.close();
      return;
    }
    this.activePanel = panel;
    this.notify();
  }

  close() {
    this.activePanel = null;
    this.notify();
  }

  isOpen(panel: Exclude<PanelType, null>) {
    return this.activePanel === panel;
  }

  getActive() {
    return this.activePanel;
  }

  subscribe(listener: Listener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify() {
    for (const listener of this.listeners) {
      listener(this.activePanel);
    }
  }
}

export const panelManager = new PanelManager();
