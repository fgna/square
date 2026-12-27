'use client';

import { useCallback, useMemo, type ComponentType } from 'react';
import { notFound } from 'next/navigation';
import type { PluginPageProps } from '@community/plugin-sdk/web';
import { useOfflinePage } from '@/components/providers/offline-worker';
import { findWebPlugin, pluginApiClient, requestAppCode, type InstalledWebPlugins } from '@/plugins';

/** Renders an installed plugin's page; unknown or uninstalled plugins are a 404. */
export function PluginView({ id, path, plugins }: { id: string; path: string[]; plugins?: InstalledWebPlugins }) {
  const installed = findWebPlugin(id, plugins);
  const api = useMemo(() => pluginApiClient(id), [id]);
  const connectApp = useCallback(() => requestAppCode(id), [id]);
  useOfflinePage(id, installed?.offline === true);
  if (!installed) notFound();
  const Page = installed.plugin.Page as ComponentType<PluginPageProps>;
  return <Page path={path} api={api} connectApp={connectApp} />;
}
