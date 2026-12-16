'use client';

import { useEffect } from 'react';

interface KeyboardShortcutsOptions {
  enabled?: boolean;
  onToggleLayer?: (index: number) => void;
  onToggleCategory?: (index: number) => void;
  onToggleCategoryAll?: (index: number) => void;
  onToggleSatellite?: () => void;
  onToggleGrid?: () => void;
  onToggleGlobe?: () => void;
  onToggleRadar?: () => void;
  onToggleAqi?: () => void;
  onOpenOps?: () => void;
  onRefresh?: () => void;
  onToggleCanary?: () => void;
  onToggleNews?: () => void;
  onToggleCameras?: () => void;
  onOpenCameraWall?: () => void;
  onToggleTrade?: () => void;
  onToggleImpact?: () => void;
  onToggleMarket?: () => void;
  onCycleViewMode?: () => void;
  onResetViewMode?: () => void;
  onScreenshot?: () => void;
  onFullscreen?: () => void;
  onSearch?: () => void;
  onHelp?: () => void;
  onEscape?: () => void;
}

export function useKeyboardShortcuts(options: KeyboardShortcutsOptions) {
  useEffect(() => {
    if (options.enabled === false) return;

    const isTextInputTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      if (target.isContentEditable) return true;
      const tag = target.tagName.toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select';
    };

    const handler = (event: KeyboardEvent) => {
      if (isTextInputTarget(event.target)) {
        return;
      }

      if (event.key === '/' && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        options.onSearch?.();
        return;
      }

      if (event.key >= '1' && event.key <= '9') {
        const index = Number(event.key);

        if (index <= 6) {
          if (event.shiftKey) {
            options.onToggleCategoryAll?.(index);
          } else {
            options.onToggleCategory?.(index);
          }
        }

        options.onToggleLayer?.(index);
        return;
      }

      if (event.key.toLowerCase() === 'v') {
        if (event.shiftKey) {
          options.onResetViewMode?.();
        } else {
          options.onCycleViewMode?.();
        }
        return;
      }

      switch (event.key.toLowerCase()) {
        case '0':
          options.onToggleSatellite?.();
          break;
        case 'g':
          if (event.shiftKey) {
            options.onToggleGrid?.();
          } else {
            options.onToggleGlobe?.();
          }
          break;
        case 'r':
          options.onRefresh?.();
          break;
        case 'w':
          options.onToggleRadar?.();
          break;
        case 'q':
          options.onToggleAqi?.();
          break;
        case 'o':
          options.onOpenOps?.();
          break;
        case 'c':
          options.onToggleCanary?.();
          break;
        case 'n':
          options.onToggleNews?.();
          break;
        case 't':
          options.onToggleTrade?.();
          break;
        case 'i':
          options.onToggleImpact?.();
          break;
        case 'k':
          // Stop the keystroke landing in the camera search box that this opens.
          event.preventDefault();
          if (event.shiftKey) {
            options.onOpenCameraWall?.();
          } else {
            options.onToggleCameras?.();
          }
          break;
        case 'm':
          options.onToggleMarket?.();
          break;
        case 's':
          options.onScreenshot?.();
          break;
        case 'f':
          options.onFullscreen?.();
          break;
        case '?':
          options.onHelp?.();
          break;
        case 'escape':
          options.onEscape?.();
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [options]);
}
