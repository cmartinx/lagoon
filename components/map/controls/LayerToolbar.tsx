'use client';

import { useMemo, useState } from 'react';

import type { LayerToggleKey } from '@/components/map/layers/types';
import { layerCategories, type LayerCategory } from '@/lib/layers/categories';
import { cn } from '@/lib/utils';

type ToggleState = Record<LayerToggleKey, boolean>;

interface LayerToolbarProps {
  toggles: ToggleState;
  onToggle: (key: LayerToggleKey) => void;
  onToggleCategoryAll: (categoryId: LayerCategory['id']) => void;
  externalExpandedCategory?: LayerCategory['id'] | null;
  onExpandedCategoryChange?: (categoryId: LayerCategory['id'] | null) => void;
}

export function LayerToolbar({
  toggles,
  onToggle,
  onToggleCategoryAll,
  externalExpandedCategory,
  onExpandedCategoryChange,
}: LayerToolbarProps) {
  const [localExpanded, setLocalExpanded] = useState<LayerCategory['id'] | null>(null);

  const expanded = externalExpandedCategory ?? localExpanded;
  const setExpanded = (value: LayerCategory['id'] | null) => {
    setLocalExpanded(value);
    onExpandedCategoryChange?.(value);
  };

  const stats = useMemo(() => {
    return Object.fromEntries(
      layerCategories.map((category) => {
        const activeCount = category.layers.filter((layer) => toggles[layer.id]).length;
        return [category.id, { activeCount, total: category.layers.length }];
      }),
    ) as Record<LayerCategory['id'], { activeCount: number; total: number }>;
  }, [toggles]);

  return (
    <div className="layer-toolbar tactical-frame">
      {layerCategories.map((category) => {
        const categoryStats = stats[category.id];
        const hasActive = categoryStats.activeCount > 0;
        const allActive = categoryStats.activeCount === categoryStats.total;
        const isExpanded = expanded === category.id;

        return (
          <div key={category.id} className="relative">
            {isExpanded ? (
              <div className="layer-sublayers">
                {category.layers.map((layer) => (
                  <button
                    key={layer.id}
                    type="button"
                    onClick={() => onToggle(layer.id)}
                    className={cn('layer-toggle w-full', toggles[layer.id] && 'active')}
                  >
                    <span className="layer-toggle-dot" />
                    <span>{layer.label}</span>
                  </button>
                ))}
              </div>
            ) : null}

            <button
              type="button"
              onClick={() => setExpanded(isExpanded ? null : category.id)}
              onContextMenu={(event) => {
                event.preventDefault();
                onToggleCategoryAll(category.id);
              }}
              className={cn(
                'layer-category-btn',
                hasActive && 'has-active',
                allActive && 'all-active',
                isExpanded && 'active-category',
                isExpanded && 'tactical-frame tactical-frame-sm',
              )}
            >
              <span>{category.label}</span>
              {hasActive ? (
                <span className={cn('layer-category-count', allActive ? 'critical' : 'warning')}>
                  {categoryStats.activeCount}
                </span>
              ) : null}
            </button>
          </div>
        );
      })}
    </div>
  );
}
