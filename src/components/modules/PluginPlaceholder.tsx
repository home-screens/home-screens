'use client';

import { Puzzle } from 'lucide-react';
import { useTranslate } from '@/i18n';
import { usePluginStore } from '@/stores/plugin-store';

interface PluginPlaceholderProps {
  moduleType: string;
}

/**
 * Rendered when a plugin module type is in the config but the plugin isn't
 * loaded: while it is switched off, when it is installed and on but would
 * not start, after a restore that could not bring it back, or when it is
 * missing. Says what to do, with the plugin's name when a backup told the
 * hub what it was, and never its id. A switched-off plugin is unnamed: its
 * name is in a manifest nobody loaded.
 */
export default function PluginPlaceholder({ moduleType }: PluginPlaceholderProps) {
  const t = useTranslate('modules');
  const switchedOff = usePluginStore((s) => s.switchedOffPlugins.has(moduleType));
  const notStarting = usePluginStore((s) => {
    for (const error of s.errors.values()) if (error.moduleType === moduleType) return true;
    return false;
  });
  const name = usePluginStore((s) => s.awaitingPlugins.get(moduleType));
  return (
    <div className="flex flex-col items-center justify-center w-full h-full bg-hs-card/80 text-hs-text-muted rounded-lg gap-2">
      <Puzzle className="w-8 h-8 text-hs-text-faint" />
      <span className="text-xs text-center px-2">
        {switchedOff
          ? t('common.pluginSwitchedOff')
          : notStarting
            ? t('common.pluginNotWorking')
            : name ? t('common.pluginNeededNamed', { name }) : t('common.pluginNeeded')}
      </span>
    </div>
  );
}
