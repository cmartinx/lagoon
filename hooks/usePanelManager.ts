'use client';

import { useEffect, useState } from 'react';

import { panelManager, type PanelType } from '@/lib/ui/panel-manager';

export function usePanelManager() {
  const [activePanel, setActivePanel] = useState<PanelType>(() => panelManager.getActive());

  useEffect(() => panelManager.subscribe(setActivePanel), []);

  return {
    activePanel,
    openPanel: panelManager.open.bind(panelManager),
    showPanel: panelManager.show.bind(panelManager),
    closePanel: panelManager.close.bind(panelManager),
    isOpen: panelManager.isOpen.bind(panelManager),
  };
}
