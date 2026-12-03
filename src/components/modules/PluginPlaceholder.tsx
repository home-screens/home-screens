'use client';

import { Puzzle } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { usePluginStore } from '@/stores/plugin-store';

interface PluginPlaceholderProps {
  moduleType: string;
}

/**
 * Rendered when a plugin module type is in the config but the plugin isn't
 * loaded: after a restore that could not bring it back, or while it is
 * switched off or broken. Says what to do, with the plugin's name when a
 * backup told the hub what it was, and never its id.
 */
export default function PluginPlaceholder({ moduleType }: PluginPlaceholderProps) {
  const t = useTranslate('modules');
  const name = usePluginStore((s) => s.awaitingPlugins.get(moduleType));
  return (
    <div className="flex flex-col items-center justify-center w-full h-full bg-hs-card/80 text-hs-text-muted rounded-lg gap-2">
      <Puzzle className="w-8 h-8 text-hs-text-faint" />
      <span className="text-xs text-center px-2">
        {name ? t('common.pluginNeededNamed', { name }) : t('common.pluginNeeded')}
      </span>
    </div>
  );
}
