/**
 * Web side of a plugin: web/index.tsx default-exports a WebPlugin.
 *
 * The Core renders `Page` for every path below /p/<plugin id> inside the member
 * area, so it appears in the installed web app (PWA) as well. Texts come from
 * the plugin's messages under plugin.<plugin id> (next-intl).
 */
/** API client limited to the plugin's own routes (/api/p/<plugin id>/…). */
export interface PluginApiClient {
  get<T = unknown>(path: string): Promise<T>;
  post<T = unknown>(path: string, body?: unknown): Promise<T>;
  put<T = unknown>(path: string, body?: unknown): Promise<T>;
  delete<T = unknown>(path: string): Promise<T>;
}

/** What a member types into the plugin's native app to connect it. */
export interface AppCode {
  /** Address of this instance's API, e.g. https://community.example.com. */
  address: string;
  /** Works once. */
  code: string;
  expiresInSeconds: number;
}

export interface PluginPageProps {
  /** Path segments below /p/<plugin id>; empty on the start page. */
  path: string[];
  api: PluginApiClient;
  /** Only for a plugin with "apps": true in plugin.json; otherwise the call is refused. */
  connectApp(): Promise<AppCode>;
}

export interface WebPlugin {
  /** A React component, e.g. `function Page({ path, api }: PluginPageProps) { … }`. */
  Page: (props: PluginPageProps) => unknown;
  /**
   * Optional look of the sign-in and registration pages, used only when this
   * plugin is the instance's start page ("home" in community.plugins.json).
   * It frames the Core's own forms: render `children` exactly once. The forms,
   * sign-in logic and legal links stay the Core's.
   */
  AuthFrame?: (props: { children: unknown }) => unknown;
}
