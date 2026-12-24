---
title: Plugin development
nextjs:
  metadata:
    title: Plugin development
    description: Build plugins for Home Screens. Runtime-loaded modules with an SDK, a server-side API proxy, secrets, auth adapters, shared state, and a config UI.
    alternates:
      canonical: /docs/plugin-development
---

This page is for people writing a plugin. To install one, see the [Plugins guide](/docs/plugins).

Plugins let you add new module types to Home Screens without modifying the core codebase. A plugin is a self-contained bundle that provides a React component, a manifest describing its metadata and configuration, and optionally a custom editor panel. Once installed, a plugin's module appears in the editor palette alongside built-in modules and can be placed on any screen.

---

## How Plugins Work

Plugins follow the same module registry pattern as built-in modules, but load dynamically at runtime instead of being compiled into the app. The key differences:

- **Module type namespacing**: plugin modules are registered as `plugin:<moduleType>` (e.g., `plugin:weather-radar`) to avoid collisions with built-in types.
- **IIFE bundles**: plugins ship as a single JavaScript bundle that assigns exports to `window.__HS_PLUGIN__`. React and ReactDOM are provided by the host as globals, so plugins don't need to bundle their own copies.
- **Declarative config**: plugins define their configuration UI via a JSON schema in the manifest (`configSchema`), or provide a custom React component for more complex editors.
- **Server-side proxy**: plugins call external APIs through a proxy endpoint that injects secrets, validates domains, and enforces rate limits.

### Loading Sequence

When the app starts, plugin loading follows this sequence:

1. Fetch the installed plugins list from `/api/plugins/installed`
2. Load every enabled plugin in parallel; within each one, fetch its `manifest.json` first, then its version-stamped `dist/bundle.js`
3. Execute each bundle via inline `<script>` injection, reading exports from `window.__HS_PLUGIN__`
4. Register the plugin in the module registry and the Zustand plugin store
5. (Editor and its Preview window) Load dev plugins from `localStorage` and start hot-reload polling
6. (Editor only) Run any pending config migrations, sequentially, to avoid concurrent config writes

Steps 5 and 6 run in that order on purpose: a dev override that fails to load falls back to the installed copy, which can queue a migration the loop still has to process. Both steps are skipped on a display page, which is unauthenticated and could not write config anyway. A Preview window runs step 5 only, and only to render.

---

## Plugin Manifest

Every plugin must include a `manifest.json` at its root. This file defines metadata, configuration, permissions, and exports.

```json
{
  "id": "my-plugin",
  "name": "My Plugin",
  "version": "1.0.0",
  "description": "A brief description of what this plugin does.",
  "author": "Your Name",
  "license": "MIT",
  "minAppVersion": "0.18.0",
  "moduleType": "my-widget",
  "category": "Personal",
  "icon": "sparkles",
  "defaultConfig": {
    "message": "Hello, world!",
    "refreshInterval": 60
  },
  "defaultSize": { "w": 400, "h": 300 },
  "permissions": ["network"],
  "allowedDomains": ["api.example.com"],
  "exports": {
    "component": "default",
    "configSection": "ConfigSection"
  }
}
```

### Manifest Fields

The host only *rejects* a manifest missing `id`, `name`, `version`, `moduleType`, or `category`. Everything else in this table is required for a good listing and for registry submission, and `exports.component` falls back to the bundle's `default` export when omitted. Treat the whole table as required when you publish; treat the five above as the hard floor.

| Field | Type | Description |
|---|---|---|
| `id` | string | Unique plugin identifier. Alphanumeric, hyphens, and underscores only. |
| `name` | string | Human-readable display name shown in the editor palette. |
| `version` | string | Semver version string (e.g., `"1.2.0"`). |
| `description` | string | Short description of the plugin. |
| `author` | string | Plugin author name. |
| `license` | string | SPDX license identifier (e.g., `"MIT"`). |
| `minAppVersion` | string | Minimum Home Screens version required. Compared against the app's release line only, so a pre-release build like `1.8.0-rc.0` satisfies a `minAppVersion` of `1.8.0` rather than being treated as older than it. |
| `moduleType` | string | The module type name. Registered as `plugin:<moduleType>` in the app. |
| `category` | string | Module palette category (e.g., `"Weather & Environment"`, `"Personal"`, or any custom string). |
| `icon` | string | Lucide icon name (e.g., `"sparkles"`, `"cloud-rain"`). |
| `defaultConfig` | object | Default configuration values for new instances of this module. |
| `defaultSize` | object | Default grid size as `{ w: number, h: number }` in pixels. A size bigger than the screen is shrunk to fit, keeping its shape. |
| `exports` | object | Maps export names in your bundle: `component` (defaults to `default`), `configSection` (optional, see [Custom Config Section](#custom-config-section)), and `stateProvider` (optional headless publisher, see [Shared State and Visibility Conditions](#shared-state-and-visibility-conditions)). |

### Optional Fields

| Field | Type | Description |
|---|---|---|
| `defaultStyle` | object | Partial `ModuleStyle` overrides (e.g., `{ "fontSize": 26 }`). |
| `fillsCanvasOnAdd` | boolean | Start new instances at the full screen size instead of `defaultSize`, portrait or landscape. The module can still be resized and styled. For full-screen plugins. |
| `configSchema` | object | JSON Schema with UI widget annotations for declarative config rendering (see below). Ignored entirely if your bundle also exports a `ConfigSection`. |
| `settingsSchema` | object | Same dialect as `configSchema`, but for values shared by every instance of the plugin rather than per module (see [Settings Schema](#settings-schema)). |
| `dataRequirements` | array | Data the plugin needs from the host: `"location"`, `"weather"`, `"calendar"`. |
| `prefetchUrl` | string | URL to prefetch on the display for faster initial load. Registered with a 5-minute TTL. |
| `secrets` | array | API keys and credentials the plugin requires (see [Plugin Secrets](#plugin-secrets)). |
| `auth` | object | Server-side auth adapter for APIs that need more than a static key: a declarative OAuth2 flow or the named Garmin Connect adapter. The host runs the entire sign-in flow and injects the resulting token into proxy requests (see [Server-Side Auth](#server-side-auth)). |
| `allowedDomains` | array | Domains the plugin proxy can reach (e.g., `["api.example.com", "*.openweathermap.org"]`). Required for `pluginFetch` to work. |
| `permissions` | array | Declared capabilities: `"network"`, `"secrets"`, `"events"`, `"storage"`, `"oauth"`, `"localNetwork"`. <!-- unreleased: plugin storage -->`"storage"` is needed to [save data and pictures](#saving-data-and-pictures). <!-- /unreleased -->All except `"localNetwork"` are informational (transparency only); `"localNetwork"` is **runtime-enforced**: without it the proxy rejects URLs that resolve to RFC1918 / mDNS / link-local / loopback addresses. With it, those become reachable and only cloud-metadata and unspecified addresses stay blocked (see [LAN access](#lan-access)). Required for any plugin whose `allowedDomains` uses the `*` wildcard. |
| `configMigrations` | object | Version-keyed migration rules for renaming or adding config fields on update. |
| `translations` | object | BCP-47 tag → path to a dictionary JSON file inside the plugin (e.g. `{ "de-DE": "translations/de-DE.json" }`). Looked up under the namespace `plugin:<pluginId>` via `__HS_SDK__.translate`. See [Translations](#translations) below. |
| `providesState` | array | Shared-state keys the plugin publishes via `__HS_SDK__.publishState`, so the editor's visibility-condition picker can offer them. Each entry is `{ "key": "...", "label": "...", "sampleValues": ["..."] }` (sampleValues optional). Keys are declared un-prefixed, use only `a-z 0-9 _ : . -`, and the host prefixes them with `plugin:<id>:` (id lowercased). See [Shared State and Visibility Conditions](#shared-state-and-visibility-conditions). |

### Config Schema

The `configSchema` field uses a JSON Schema dialect with UI widget annotations. The editor renders config controls automatically from this schema, so many plugins don't need a custom `ConfigSection` component at all.

{% callout type="warning" title="configSchema and ConfigSection are mutually exclusive" %}
The schema renderer is a **fallback**. If your bundle exports a `ConfigSection`, the editor renders that and nothing else: every field in `configSchema` silently disappears from the property panel, with no error and no visual clue. Pick one. If you ship a `ConfigSection`, it must render every control you want the user to have. See [Custom Config Section](#custom-config-section).
{% /callout %}

```json
{
  "configSchema": {
    "type": "object",
    "properties": {
      "message": {
        "type": "string",
        "title": "Message",
        "description": "Text to display in the widget.",
        "ui:widget": "text",
        "ui:placeholder": "Enter a message..."
      },
      "refreshInterval": {
        "type": "number",
        "title": "Refresh Interval",
        "description": "How often to refresh data, in seconds.",
        "minimum": 10,
        "maximum": 3600,
        "ui:widget": "slider",
        "ui:step": 10
      },
      "theme": {
        "type": "string",
        "title": "Theme",
        "enum": ["light", "dark", "auto"],
        "enumLabels": ["Light", "Dark", "Auto"],
        "ui:widget": "select"
      },
      "showHeader": {
        "type": "boolean",
        "title": "Show Header",
        "ui:widget": "toggle"
      },
      "headerColor": {
        "type": "string",
        "title": "Header Color",
        "ui:widget": "color",
        "ui:showWhen": { "field": "showHeader", "equals": true }
      },
      "advancedMode": {
        "type": "boolean",
        "title": "Advanced Mode",
        "ui:group": "Advanced"
      },
      "notes": {
        "type": "string",
        "title": "Notes",
        "ui:widget": "textarea"
      }
    }
  }
}
```

**Available widgets:** `text`, `textarea`, `number`, `slider`, `toggle`, `select`, `multiselect`, `color`, `time`

**Layout annotations:**

- `ui:group`: groups fields under a visual section heading
- `ui:showWhen`: conditionally shows a field based on another field's value
- `ui:placeholder`: placeholder text for text/textarea inputs
- `ui:step`: step increment for slider/number inputs

**Nested types:** Properties with `type: "array"` use an `items` sub-schema; properties with `type: "object"` use nested `properties`.

### Settings Schema

`configSchema` describes per-instance config, each module instance on the canvas gets its own values. `settingsSchema` is for the opposite case: values shared by every instance of the plugin, like a connection URL or a poll interval, stored once on the plugin's `installed.json` record instead of per module. It uses the same JSON Schema dialect and widget set as `configSchema` above, and the editor renders it in the plugin manager rather than the module's config panel.

```json
{
  "settingsSchema": {
    "type": "object",
    "properties": {
      "serverUrl": {
        "type": "string",
        "title": "Server URL",
        "ui:widget": "text",
        "ui:placeholder": "http://homeassistant.local:8123"
      }
    }
  }
}
```

Values reach your plugin code via `__HS_SDK__.getPluginSettings()`, and are also passed as a prop to your `stateProvider` component if you export one. A `ConfigSection` can write them inline with the editor-only `__HS_SDK__.setPluginSettings()` (merge semantics), so connection setup can live right in the module panel instead of a separate settings screen. Secrets never belong here, declare those with the manifest `secrets` field instead (see [Plugin Secrets](#plugin-secrets)). If a plugin declares `settingsSchema`, a **Plugin settings** button appears on its card in the Installed tab.

---

## Installing Plugins

### From the Registry

Plugins are distributed through a central registry hosted at `home-screens/home-screens-plugins` on GitHub. The editor's plugin browser fetches the registry and shows available plugins with their descriptions, permissions, and version history.

To install a plugin:

1. Open the editor and navigate to the plugin browser
2. Browse or search for the plugin you want
3. Click **Install**, check what the plugin can do, and click **Install** again

You get the newest version your Home Screens can run. There is no list of versions to choose from.

Behind the scenes, the install process:

1. Fetches the registry index from GitHub (`plugins.json`)
2. Downloads the plugin tarball from the version's `downloadUrl`
3. Verifies the SHA-256 checksum against the registry entry
4. Extracts the tarball to `data/plugins/<pluginId>/`
5. Validates the extracted `manifest.json`
6. Records the installation in `data/plugins/installed.json`

### Beta Versions

Some plugins offer a beta channel, pre-release builds you can try before they become the stable release. Turn on **Show beta plugins** in the plugin browser's Browse tab to see them; beta plugins and versions are marked with a **Beta** badge in Browse, Installed, and Updates. Installing a beta build shows a short warning that it's still being tested. A plugin you've already installed from the beta channel keeps getting beta updates regardless of the toggle; turning it off just stops beta plugins from showing up while you're browsing for new ones.

If you want off a beta, the **Updates** tab shows a **Go back to stable** row for any plugin whose installed beta is newer than the latest stable release. It appears whether or not *Show beta plugins* is on, and switching back keeps your saved API keys and connected accounts, so you don't have to uninstall and reinstall.

### From a file

If the tarball is already on your computer, click **Install from file…** in the plugin browser's Browse tab and choose it (or drop it on the window). Nothing needs to be hosted anywhere.

- The hub opens the file first and shows the plugin's name, version, permissions, required keys and SHA-256. Nothing is installed until you press **Install**.
- It accepts a `.tgz` or `.tar.gz` of at most 50 MB and runs the same extract and validate checks as every other install. A file that fails them is refused. With **Show advanced options** on (Settings > System & updates), the refusal also gives the hub's reason in English (a missing `manifest.json`, a missing `dist/bundle.js`, an invalid manifest); without it, only the plain sentence in the household's language shows.
- The plugin shows an **External** pill in the Installed tab. Its **Upload a newer file** button takes the next build; settings, saved keys and connected accounts are kept.
- An update can be the same version again, which is the quick way to test a rebuilt bundle on a real kiosk without bumping the version. A file that holds a different plugin is refused.
- A plugin installed from a URL can be updated from a file too (**Use a file instead** in its update window); the stored URL is kept.
- Like URL installs, a file cannot overwrite a plugin ID already installed from the marketplace.

### From a URL

You can also install a plugin directly from any HTTPS tarball URL, useful for private plugins, pre-release builds, or forks that are not in the public registry. Click **Install from URL…** in the plugin browser's Browse tab and paste the tarball URL.

- The URL may include a `{version}` placeholder (e.g. `https://example.com/my-plugin-{version}.tgz`) so the editor can swap versions on later updates without asking you to re-enter the full URL.
- Externally installed plugins show an **External** pill in the Installed tab and get a per-plugin **Update** button that re-downloads from the stored URL.
- URL installs run through the same extract/validate pipeline as marketplace installs. They **cannot overwrite** a plugin ID already installed from the marketplace (checked again after acquiring the per-ID lock to close the TOCTOU race).
- A tarball may be at most 50 MB, for registry installs too; a larger download is dropped while it is still arriving.
- A tarball that holds a link (symbolic or hard) or any other special file is refused.
- `http://localhost` and `http://127.0.0.1` work only as the address you type, for local testing. Every redirect must go to a public https address.

### API Endpoints

| Endpoint | Method | Description |
|---|---|---|
| `/api/plugins/registry` | GET | Fetch the plugin registry (cached 5 minutes) |
| `/api/plugins/installed` | GET | List installed plugins with a content hash for change detection |
| `/api/plugins/install` | POST | Install a plugin from the registry (`{ pluginId, version }`) |
| `/api/plugins/install-external` | POST | Install a plugin from any HTTPS tarball URL (`{ tarballUrl, version? }`), the URL may include a `{version}` placeholder |
| `/api/plugins/install-file` | POST | Install a plugin from an uploaded tarball (the request body is the `.tgz` itself). `?check=1` only describes the plugin and installs nothing; `?expect=<pluginId>` refuses any other plugin; `?sha256=<hex>` refuses a file other than the one checked |
| `/api/plugins/install` | DELETE | Uninstall a plugin (`{ pluginId }`) and remove its modules from every screen |
| `/api/plugins/install` | PATCH | Enable/disable a plugin, clear migration state, or take one row off the list a restore left (`{ pluginId, enabled?, clearPrevVersion? }`, or `{ forgetAwaiting: "<moduleType>" }`) |
| `/api/plugins/manifest/<id>` | GET | Read a plugin's manifest |
| `/api/plugins/bundle/<id>` | GET | Serve a plugin's JavaScript bundle |
| `/api/plugins/asset/<id>/<path>` | GET | Serve a file from inside a plugin's directory, such as a translation dictionary |
| `/api/plugins/settings/<id>` | GET / PUT | Read and write the plugin-level values declared by `settingsSchema` |

---

## Developing a Plugin

The fastest way to get started is to clone the official plugin template:

```bash
git clone https://github.com/home-screens/home-screens-plugin-template my-plugin
cd my-plugin
npm install
```

The template includes a working manifest, a minimal React component, a Vite config that builds the bundle, and a `npm run dev` script for [dev mode](#dev-mode). See the [plugin template repository](https://github.com/home-screens/home-screens-plugin-template) for full setup instructions.

For a real-world example of a fully functional plugin built from an existing built-in module, see the [Standings plugin](https://github.com/home-screens/home-screens-plugin-standings). It demonstrates API proxy usage, custom config sections, multiple view modes, and the complete plugin lifecycle, a good reference for building anything non-trivial.

### Project Structure

A minimal plugin project looks like this:

```
my-plugin/
  manifest.json          # Plugin metadata and config schema
  src/
    index.tsx            # Main component + optional ConfigSection
  dist/
    bundle.js            # Built IIFE bundle (output)
```

### Writing the Component

Your plugin's main component receives its config as props. Use the host SDK (`window.__HS_SDK__`) for shared utilities. External data goes through `pluginFetch`, which posts to the proxy on your behalf:

```tsx
import { useEffect, useState } from 'react';

const { ModuleLoadingState, getHostSettings, pluginFetch } = window.__HS_SDK__;

export default function MyWidget({ config }: { config: { message: string; refreshInterval: number } }) {
  const settings = getHostSettings();
  const [data, setData] = useState<{ value: string } | null>(null);
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const res = await pluginFetch('my-plugin', {
          url: 'https://api.example.com/data',
          cacheTtlMs: config.refreshInterval * 1000,
        });
        if (!res.ok) throw new Error(`Upstream ${res.status}`);
        const json = await res.json();
        if (alive) { setData(json); setError(undefined); }
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : String(err));
      }
    };
    load();
    const id = setInterval(load, config.refreshInterval * 1000);
    return () => { alive = false; clearInterval(id); };
  }, [config.refreshInterval]);

  return (
    <ModuleLoadingState loading={!data} error={error}>
      <div style={{ padding: 16 }}>
        <h2>{config.message}</h2>
        <p>Timezone: {settings.timezone}</p>
        <p>{data?.value}</p>
      </div>
    </ModuleLoadingState>
  );
}
```

`api.example.com` stands in for the service your plugin reads. Put the real one in the code and in the manifest's `allowedDomains`; the proxy refuses any address that is not listed there.

{% callout type="warning" title="useFetchData cannot call the plugin proxy" %}
`useFetchData` issues a GET. The plugin proxy at `/api/plugins/proxy/<pluginId>` only exports a `POST` handler and requires a JSON body naming the upstream `url`, so a GET returns 405 and the module renders an error forever. Use `useFetchData` only for host GET routes such as `/api/weather`; use `pluginFetch` for everything outside the host.
{% /callout %}

### Plugin SDK (`window.__HS_SDK__`)

The host exposes a shared SDK on `window.__HS_SDK__` that plugins should use instead of bundling their own copies. Available in both display and editor contexts:

| Member | Type | Description |
|---|---|---|
| `useFetchData` | hook | `useFetchData(url, intervalMs)`: polls a **host** API endpoint at a set interval. It issues a GET, so it cannot call the plugin proxy; use `pluginFetch` for anything outside the host. |
| `ModuleLoadingState` | component | Renders loading/error states with consistent styling |
| `Slider` | component | Slider input control |
| `ColorPicker` | component | Color picker control |
| `Toggle` | component | Toggle switch control |
| `SectionHeading` | component | Section heading for editor panels |
| `displayCache` | object | `{ get, set, prefetch }`: client-side data cache |
| `getHostSettings` | function | Returns `{ timezone, units, latitude, longitude, displayWidth, displayHeight, appVersion }` |
| `getPluginSettings` | function | `getPluginSettings(pluginId)`: returns a copy of the plugin-level values declared by `settingsSchema` (see [Settings Schema](#settings-schema)) |
| `setPluginSettings` | function | `setPluginSettings(pluginId, updates)`: merges into those values and persists them. Returns a Promise of `{ ok, error? }`. Real behavior in the editor only. |
| `emit` | function | Emit events to the host (see [Plugin Events](#plugin-events)) |
| `on` | function | Subscribe to host-published events such as `weather.conditions`, `weather.alerts`, and `time.period` (see [Subscribing to Host Events](#subscribing-to-host-events)) |
| `pluginFetch` | function | Server-side proxy for API calls (see [API Proxy](#plugin-api-proxy)) |
| `publishState` | function | `publishState(pluginId, key, value)`: publish a named string value other modules can condition their visibility on (see [Shared State and Visibility Conditions](#shared-state-and-visibility-conditions)) |
| `clearState` | function | `clearState(pluginId, key)`: remove a published value so conditions on it evaluate as unknown again |
| `reportProviderHealth` | function | `reportProviderHealth(pluginId, status)`: tell the host your upstream service is down or recovered (see [Reporting Service Outages](#reporting-service-outages)) |
<!-- unreleased: plugin storage -->
| `getData`, `listData`, `setData`, `removeData` | functions | Keep JSON on the hub for every display (see [Saving Data and Pictures](#saving-data-and-pictures)) |
| `saveImage`, `listImages`, `removeImage` | functions | Keep pictures on the hub (see [Saving Pictures](#saving-pictures)) |
<!-- /unreleased -->
| `getAuthStatus` | function | `getAuthStatus(pluginId, memberId?)`: returns a **Promise** of `{ connected, expiresAt?, members? }` for a plugin with an [auth adapter](#server-side-auth). `memberId` and `members` are for plugins with [a sign-in for each person](#a-sign-in-for-each-person). Resolves to `{ connected: false }` on any error, so it never rejects. Read-only; connecting happens in the editor. |
| `startAuth` | function | `startAuth(pluginId)`: opens the Connection panel's sign-in flow, so a custom config section can embed its own "Connect" button (see [Server-Side Auth](#server-side-auth)). Real behavior in the editor only. |
| `locale` | string | The active BCP-47 locale tag, kept up to date as the user changes it |
| `translate` | function | `translate(key, vars?)`: looks up a translation key under the host's active locale. Plugin-shipped strings live under the namespace `plugin:<pluginId>`. See [Translations](#translations) below. |
| `formatDate` | function | `formatDate(date, pattern)`: formats a `Date` or epoch-ms value using the host's formatting locale, on the household's clock (the `timezone` from `getHostSettings`) rather than the display device's. Time zone name tokens (`z`, `O`, `x`, `X`) are not meaningful. |
| `wallClock` | function | `wallClock(date?)`: an instant (default now) on the household's clock, as `{ dayOfWeek, minuteOfDay, isoDate }` (`dayOfWeek` 0 is Sunday, `isoDate` is `YYYY-MM-DD`). Use it to bucket by day or check the hour instead of a `Date`'s own getters, which follow the display device's clock. |
| `formatNumber` | function | `formatNumber(n, opts?)`: locale-aware number formatting, taking the same options as `Intl.NumberFormat` |
| `INPUT_CLASS` | string | CSS class for editor form inputs (consistent styling) |
| `NESTED_INPUT_CLASS` | string | CSS class for nested/compact editor inputs |

`getAuthStatus` is asynchronous. Reading `.connected` off the returned Promise is always truthy, so always await it:

```tsx
const { connected } = await getAuthStatus('my-plugin');
```

`startAuth` and `setPluginSettings` are always present on `window.__HS_SDK__`, on both surfaces, so you can call them without feature-detecting. On a display they log a warning and do nothing: `startAuth` is a no-op and `setPluginSettings` resolves `{ ok: false, error: 'setPluginSettings is editor-only' }`.

Two members are genuinely absent on the display, so guard for `undefined` if a component of yours can render on both:

| Member | Type | Description |
|---|---|---|
| `AccordionSection` | component | Collapsible section for editor property panels |
| `useModuleConfig` | hook | `useModuleConfig(moduleId, screenId)`: returns `{ config, set }` for reading and updating module config |

### Translations

Plugins can ship localized strings and look them up through the host's i18n runtime. Declare a `translations` map in your manifest pointing at one JSON dictionary per BCP-47 tag, then call `__HS_SDK__.translate(key)` from your component.

```json
{
  "name": "My Plugin",
  "moduleType": "my-plugin",
  "translations": {
    "en-US": "translations/en-US.json",
    "de-DE": "translations/de-DE.json"
  }
}
```

```ts
const { translate } = window.__HS_SDK__;
translate('plugin:my-plugin.title');         // → "My Title"
translate('plugin:my-plugin.greeting', { name: 'Alex' });  // interpolation
```

At load time the loader picks the first tag in the active locale's fallback chain that has a dictionary, fetches it from `/api/plugins/asset/<pluginId>/<path>`, and registers it under the namespace `plugin:<pluginId>`. Dictionaries support the same nested + plural-form shape as the host's built-in namespaces (`core`, `editor`, `modules`, etc.).

If `translations` is omitted, `translate('plugin:<pluginId>.foo')` returns the raw key unchanged, adding i18n later is non-breaking.

### Building the Bundle

Your build tool must produce a single IIFE that assigns exports to `window.__HS_PLUGIN__`. React and ReactDOM must not be in the bundle: the host provides them as `window.React` and `window.ReactDOM`, and an import of either has to end up there. JSX must compile to `React.createElement`. The plugin template's `vite.config.ts` does all of this, and `npm run build` is the whole step.

To build with esbuild instead, add two one-line files that hand over the host's copies:

```js
// src/host-react.js
module.exports = window.React;
```

```js
// src/host-react-dom.js
module.exports = window.ReactDOM;
```

Then install esbuild and build from the plugin's folder:

```bash
npm install --save-dev esbuild

npx esbuild src/index.tsx \
  --bundle \
  --format=iife \
  --global-name=__HS_PLUGIN__ \
  --jsx=transform \
  --alias:react=./src/host-react.js \
  --alias:react-dom=./src/host-react-dom.js \
  --outfile=dist/bundle.js
```

Do not use `--external` for React here. It leaves a `require("react")` in the bundle, which no browser has, and the plugin fails to load with `Dynamic require of "react" is not supported`.

To try the result on a wall, pack the manifest and the bundle into one folder's tarball and pick it with [**Install from file…**](#from-a-file). From the folder above the plugin's:

```bash
tar -czf my-plugin.tgz my-plugin/manifest.json my-plugin/dist
```

Add `my-plugin/translations` to the end if your plugin ships [translations](#translations).

The host reads `window.__HS_PLUGIN__[manifest.exports.component]` (typically `"default"`) to find the display component, and optionally `window.__HS_PLUGIN__[manifest.exports.configSection]` for a custom editor panel and `[manifest.exports.stateProvider]` for a headless state publisher. It also looks for two conventionally named exports that cannot live in a JSON manifest because they are functions: `deriveProvidedKeys` and `searchStateKeys`, both described under [Shared State and Visibility Conditions](#shared-state-and-visibility-conditions).

### Custom Config Section

For editor UIs that go beyond what `configSchema` can express, export a `ConfigSection` component:

```tsx
const { AccordionSection, INPUT_CLASS } = window.__HS_SDK__;

export function ConfigSection({ config, onChange }) {
  return (
    <AccordionSection title="My Plugin Settings">
      <label className="block text-xs text-neutral-400 mb-1">Message</label>
      <input
        className={INPUT_CLASS}
        value={(config.message as string) ?? ''}
        onChange={(e) => onChange({ message: e.target.value })}
      />
    </AccordionSection>
  );
}
```

Reference the export in your manifest:

```json
{
  "exports": {
    "component": "default",
    "configSection": "ConfigSection"
  }
}
```

{% callout type="warning" title="A ConfigSection replaces the schema renderer" %}
Shipping a `ConfigSection` is not additive: the editor renders it *instead of* the `configSchema` controls, not alongside them. Every field in your manifest's `configSchema` will vanish from the property panel, with no error and no warning.

A plugin with a `ConfigSection` has to render every control it wants the user to have, itself. Keep `configSchema` only for plugins that have no `ConfigSection`.
{% /callout %}

**Props the host injects.** Your section receives four:

| Prop | Type | Description |
|---|---|---|
| `config` | object | The current module instance's config values |
| `onChange` | function | `onChange(updates)` shallow-merges `updates` into that config and saves |
| `moduleId` | string | Id of the selected module instance |
| `screenId` | string | Id of the screen it sits on |

`config` and `onChange` are a complete alternative to the editor-only `useModuleConfig` hook, and they are the option to reach for if you want your bundle to stay free of editor-only SDK members. If you prefer the hook, `useModuleConfig(moduleId, screenId)` returns the same `{ config, set }` pair.

The section is wrapped in an error boundary keyed on the module id, so a throw shows a "could not be shown" fallback for that one panel and leaves the rest of the editor, and any unsaved edits, intact.

### Shared State and Visibility Conditions

Plugins can publish named string values to a per-tab shared-state bus, and users can then show or hide any module based on those values (the module's **Conditions** section in the editor). A typical use is a Home Assistant plugin publishing sensor states that gate an alert widget.

```js
const { publishState, clearState } = window.__HS_SDK__;

// Publish whenever your data changes; identical re-publishes are coalesced.
publishState('my-plugin', 'binary_sensor.door', 'open');

// Optional: clear a key so conditions on it fall back to their
// "before data arrives" behavior. Keys are also cleared automatically
// when the plugin is uninstalled or disabled.
clearState('my-plugin', 'binary_sensor.door');
```

{% callout type="warning" title="Don't clear keys on unmount" %}
`clearState` is unconditional: there is no reference counting, so it clears the key even if another part of your plugin is still publishing it.

Do not call it from a component's cleanup function. Screens rotate constantly, so your module unmounts as a matter of course, and clearing there will wipe a value your own background state provider still owns. The bus holds a cleared value for 15 seconds before dropping it, which hides brief restarts, but an event-driven provider that only republishes when something upstream changes may not publish again for hours; every module conditioned on that key stays hidden until it does.

Clear a key only when its value genuinely no longer exists, such as an entity being removed or a connection dropping for good.
{% /callout %}

How keys work:

- Every key is force-prefixed with your plugin's namespace: publishing `binary_sensor.door` from plugin `my-plugin` stores `plugin:my-plugin:binary_sensor.door`. Plugin ids are lowercased in the prefix. This prevents accidental collisions between producers; it is not a security boundary.
- Home Screens publishes a few values of its own on the same bus, `calendar.*`, `weather.*` and `notes.*` (listed under [ModuleVisibility](/docs/configuration#module-visibility)). They have no `plugin:` prefix, so your keys never collide with them, and you cannot publish under those names.
- Keys use lowercase letters, digits, and `_ : . -`, up to 128 characters after prefixing. Values are strings; anything over 1&nbsp;KB is truncated to 1&nbsp;KB and published, with a console warning. An invalid key is dropped, and so is a new key that would push the store past its 256-key cap.
- Values live in the display's browser tab only. They are not persisted and not shared across displays; each kiosk tab sees only what its own plugin instances publish.
- A **reload** (a config change, a dev hot-reload) deliberately keeps your published keys, so modules conditioned on them don't blink out while your producer remounts. Only plugins missing from the new installed set get purged. The exception is a failed reload: if the installed-plugins fetch itself errors, every preserved key is purged, because nothing is going to remount and republish.

Advertise your keys so they appear in the editor's condition picker:

- **Static keys** go in the manifest's `providesState` array (declared un-prefixed; the host prefixes them).
- **Config-driven keys** (e.g. a user-configured entity list) come from a `deriveProvidedKeys(config)` function exported from your bundle. It receives a module instance's config and returns `{ key, label, sampleValues? }[]`; the host prefixes and sanitizes the results, and errors thrown by it are caught by the editor.

```js
// In your IIFE bundle, next to the component export:
window.__HS_PLUGIN__ = {
  default: MyWidget,
  deriveProvidedKeys: (config) =>
    (config.entities || []).map((e) => ({ key: e, label: e })),
};
```

#### `searchStateKeys`

For plugins with a large or remote key space (a Home Assistant install can expose thousands of entities), export a `searchStateKeys` function alongside `deriveProvidedKeys`. Like `deriveProvidedKeys`, it is a conventional named export on your bundle rather than a manifest field, because a manifest is static JSON and this has to be a function. It powers the friendly-name combobox in the editor's condition builder and is **never called on the display**.

```ts
searchStateKeys: async (query, { limit, settings }) => StateKeyDescriptor[]
```

Each returned descriptor is:

| Field | Type | Description |
|---|---|---|
| `key` | string | The **full, prefixed** bus key (`plugin:<id>:<rest>`), not the un-prefixed form you pass to `publishState` |
| `label` | string | Friendly name, e.g. "Back Door Sensor" |
| `group` | string? | Grouping header inside your results, such as an area or domain |
| `valueType` | string | `"enum"`, `"numeric"`, or `"string"` |
| `valueOptions` | array? | For `enum`: the selectable raw values, each `{ value, label? }` |
| `unit` | string? | For `numeric`: a unit hint such as `"°F"` |
| `currentValue` | string? | The live raw value if you know it cheaply. Shown as a hint, never stored. |

**Matching on the full key is part of the contract.** The host also calls `searchStateKeys` with a complete prefixed bus key as the query, to resolve an already-saved condition back to its descriptor. A label-only fuzzy matcher will return nothing for that call, and every saved condition quietly loses its value picker and unit hint.

Serve results from a short-lived cache (the editor debounces, but a burst of keystrokes still fans out), tolerate an empty query by returning the most useful `limit` keys, and don't worry about throwing: errors and timeouts degrade to the static suggestion list.

#### Reporting Service Outages

When your upstream goes down, your keys stop updating, and every module conditioned on them looks broken for no visible reason. `reportProviderHealth` closes that gap: the editor shows your message next to any condition, rule, or key that depends on your plugin, so a hidden module reads as "the service is unreachable" rather than "your condition is wrong".

```js
const { reportProviderHealth } = window.__HS_SDK__;

// On the first failure, and again on each consecutive failure:
reportProviderHealth('my-plugin', {
  ok: false,
  message: 'Home Assistant is not responding',
  since: firstFailureAtMs,
});

// Exactly once, when it comes back:
reportProviderHealth('my-plugin', { ok: true });
```

- `since` is the epoch-ms timestamp of the outage's **first** failure and must stay the same for the whole outage, so the editor can say how long it has been down.
- Report nothing while healthy. Only report `{ ok: true }` on the transition back.
- `message` is rendered verbatim, so localize it yourself with `translate` before passing it in.

For a value to stay fresh while the display rotates through screens, the publishing module instance must keep running. There are two ways to do that:

- **`backgroundProvider` instance**: users mark an instance "Run hidden in the background" in the editor, which mounts it in a persistent background layer independent of screen rotation. Simple, but the plugin still needs a module instance on the canvas to act as the publisher.
- **`stateProvider` export** (recommended), a headless component the host mounts once per plugin, with no module instance required. It's fed a demand-driven `demandedKeys` list, every shared-state key of your plugin's namespace that's actually referenced by a module's or a screen's visibility conditions, a display rule, a Text-module token, or a Text look's conditions or replacement text anywhere on the display, and should publish only those, clearing a key when it drops out of the list. Because it's demand-driven, it also runs live in the editor tab (fed from the draft config), so condition verdicts update as you build them without needing an actual display open. See the manifest's `exports.stateProvider` field for the full contract.

### Dev Mode

During development, you can load a plugin directly from a local dev server without going through the registry. This lets you iterate quickly with hot reloading.

1. **Start a local server** that serves `manifest.json` and `dist/bundle.js` from the root (e.g., `http://localhost:5555/manifest.json`)

2. **Register the dev plugin**: turn on **Show advanced options** under **Settings > System & updates**, then click **Plugins** and paste that URL in the **Developer** tab, which only shows with that switch on. (There is no browser-console equivalent: `loadDevPlugin` lives in host source behind the build-time `@/` alias and is not exposed on `window`.)

When a dev plugin is loaded:

- The manifest is fetched from `<url>/manifest.json`
- The bundle is fetched from `<url>/dist/bundle.js`
- The manifest is registered server-side via `POST /api/plugins/dev` so the proxy can find it
- The plugin is registered client-side in the module registry and Zustand store
- The dev mapping is stored in `localStorage` (not in the config file)
- **Hot reload polling** starts automatically, checking the bundle's ETag every 2 seconds and reloading when it changes

Registering a dev plugin also runs the **full** manifest validation server-side and writes `manifest.json` into `data/plugins/<id>/` with an enabled `installed.json` entry, so a dev plugin shows up in the Installed tab and a manifest that fails validation is rejected with an error before `pluginFetch` will work at all. To unload one, use the **Unload** button on its card in the Developer tab.

{% callout type="note" title="Dev overrides apply in the editor tab only" %}
A dev plugin overrides the installed version of the same plugin **in the editor and in the window its Preview button opens**. Preview shows the same dev build full size, the way a wall would, and reloads it when the bundle changes. It only renders: registering the dev plugin and migrating config stay with the editor tab.

Any other `/display` tab in the same browser loads the installed copy, even though `localStorage` is shared across the origin: the display path deliberately ignores dev plugins, so that a plugin with a dev override registered in this browser doesn't vanish from the kiosk entirely.

So test dev builds in the editor and its Preview. To see a build on a real kiosk, install it for real; **Install from file…** takes the tarball straight from your computer, and **Install from URL…** accepts a pre-release tarball.
{% /callout %}

---

## Plugin API Proxy

Plugins should never embed API keys in their client-side bundle. Instead, they use `pluginFetch` to make requests through a server-side proxy that injects secrets and enforces security policies.

### How It Works

```
Plugin component                    Server proxy                     External API
       |                                |                                |
       |-- pluginFetch(id, options) --> |                                |
       |                                |-- validate domain ----------> |
       |                                |-- resolve {{secret}} -------> |
       |                                |-- fetch upstream -----------> |
       |                                |<--- response -----------------|
       |<--- proxied response ---------|                                |
```

### Usage

```tsx
const { pluginFetch } = window.__HS_SDK__;

// Simple GET request
const res = await pluginFetch('my-plugin', {
  url: 'https://api.example.com/data',
  secretInjections: {
    header: { 'Authorization': 'Bearer {{api_key}}' }
  },
  cacheTtlMs: 300000  // cache for 5 minutes
});
const data = await res.json();

// POST request with query parameter secrets
const res = await pluginFetch('my-plugin', {
  url: 'https://api.example.com/search',
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  payload: JSON.stringify({ query: 'test' }),
  secretInjections: {
    query: { 'apikey': '{{api_key}}' }
  }
});
```

### `pluginFetch` Options

| Option | Type | Default | Description |
|---|---|---|---|
| `url` | string | (required) | The upstream URL to fetch. Must match a domain in `allowedDomains`. |
| `method` | string | `"GET"` | HTTP method. Allowed: `GET`, `POST`, `PUT`, `PATCH`. |
| `headers` | object | `{}` | Headers to send to the upstream server. |
| `payload` | string | none | Request body for POST/PUT/PATCH requests. Capped at 1 MB. |
| `secretInjections` | object | none | Secret placeholders to resolve (see below). |
| `cacheTtlMs` | number | `60000` | Cache TTL for GET responses (0 to disable, max 1 hour). |
| `skipAuth` | boolean | `false` | Skip auth-adapter token injection for this one request. Use it for a public endpoint that lives on a `tokenTargetDomains` host and would reject an `Authorization` header. |
| `memberId` | string | none | Whose sign-in to use, for a plugin with [a sign-in for each person](#a-sign-in-for-each-person). |

### Secret Injection

The `secretInjections` object supports three targets:

- **`header`**: key-value pairs added to the upstream request headers. Values containing `{{secret_key}}` placeholders are resolved from the plugin's secret store before sending.
- **`query`**: key-value pairs added as query parameters. Placeholders are resolved the same way.
- **`basic`**: `{ "username": "...", "password": "..." }` for services that sign in with HTTP Basic. Placeholders are resolved the same way, and the proxy sends `Authorization: Basic` with the pair base64-encoded, replacing any `Authorization` header the request already carried. Either value may be plain text, for example `{ "username": "admin", "password": "{{device_password}}" }`.

For example, if a plugin declares a secret with key `api_key` and the user has configured it to `"sk-abc123"`, then `"Bearer {{api_key}}"` resolves to `"Bearer sk-abc123"` on the server. The raw secret value never reaches the client.

A placeholder whose secret is not saved yet (a fresh install, or a backup restored without its keys) is not sent upstream. The proxy answers HTTP 409 and names the key:

```json
{ "error": "secret_missing", "key": "api_key", "message": "A key this plugin needs isn't saved yet. Add it in the plugin's settings in the editor." }
```

Show this as "add the key in the editor" rather than as a connection error; asking again changes nothing until the key is saved.

### Proxy Constraints

- **Domain allowlist**: the proxy only forwards requests to domains declared in the manifest's `allowedDomains`. Wildcard prefixes are supported (e.g., `*.example.com` matches `api.example.com`).
- **Rate limiting**: 60 requests per minute per plugin (240 for plugins with the `localNetwork` permission, since self-hosted LAN services like Home Assistant tolerate frequent polling). Returns HTTP 429 when exceeded.
- **Request body**: `payload` is capped at 1 MB; anything larger comes back as HTTP 413.
- **Response size**: maximum 5 MB per response.
- **Timeout**: upstream requests time out after 15 seconds on the hub. On the display, `pluginFetch` gives up after 60 seconds and the SDK's `useFetchData` after 15, so a request can never hang a module after a network drop. A timed-out `pluginFetch` rejects like any other network error; `useFetchData` reports it as its error and keeps the last data.
- **Redirects**: followed manually, up to 5 hops. Every hop is re-checked against `allowedDomains` and the SSRF rules, so an upstream that redirects to a host you did not declare fails rather than being followed. A hop to another origin goes on without the headers the proxy added (the `secretInjections.header` values and the sign-in token), the way a browser drops `Authorization`; headers your plugin set itself ride on. A hop from https down to http is refused with HTTP 403 when the request carries saved keys or a sign-in token. Exceeding the hop limit returns HTTP 502.
- **Caching**: GET responses with text/JSON/XML content types are cached per sign-in + URL + headers hash, with the TTL specified by `cacheTtlMs`. The cache holds at most 50 entries across all plugins, so a plugin fetching many distinct URLs will evict its own earlier entries.

---

<!-- unreleased: plugin storage -->
## Saving Data and Pictures

A plugin can keep JSON and pictures on the hub. Every display and the editor see the same copy, and it survives a restart, a plugin update and a cleared browser. Add `"storage"` to the manifest's `permissions`; without it every call is refused with `no-permission`.

```tsx
const { getData, setData, saveImage, listImages } = window.__HS_SDK__;

const saved = await getData('my-plugin', 'last-seen');   // { value, revision } or null
const result = await setData('my-plugin', 'last-seen', { id: 42 });
if (!result.ok) console.warn(result.code, result.message);
```

| Call | Answers |
|---|---|
| `getData(pluginId, key)` | `{ value, revision }`, or `null` when nothing is saved under the key |
| `listData(pluginId, prefix?)` | An array of `{ key, value, revision }` |
| `setData(pluginId, key, value, { ifRevision? })` | `{ ok: true, revision }` or `{ ok: false, code, message, current? }` |
| `removeData(pluginId, key)` | `{ ok: true }` or `{ ok: false, code, message }` |
| `saveImage(pluginId, key, { url, headers?, secretInjections?, skipAuth?, memberId?, replace? })` | `{ ok: true, image }` or `{ ok: false, code, message }` |
| `listImages(pluginId)` | An array of `{ key, url, width, height, bytes, savedAt }`, the shape of `image` above |
| `removeImage(pluginId, key)` | `{ ok: true }` or `{ ok: false, code, message }` |

- **Reads reject, saves do not.** A read that could not reach the hub rejects, so you never mistake a lost connection for "nothing saved" and write an empty list over a full one. A save or a removal always resolves, with `ok: false` when it did not happen.
- **Keys** are 1 to 128 letters, digits, dots, colons, dashes or underscores. Give each thing its own key (`msg:123`) instead of one growing list, and find them with a prefix: `listData('my-plugin', 'msg:')`.
- **Several displays run your plugin at once.** The last save wins unless you pass `ifRevision` with the `revision` you read. If somebody else saved in between, you get `conflict` with what is there now in `current`. `ifRevision: null` means "only if nothing is saved yet".
- **Save when something changes, not on a timer.** Each change is a write to the SD card. Saving a value that is already there writes nothing and does not count toward the limit.
- **Do not keep passwords or keys here.** Any display can read this data, and it is in every backup. Use [Plugin Secrets](#plugin-secrets).
- **People can leave.** If you save something under a family member's id, handle a person who no longer exists: removing somebody does not remove what your plugin saved about them.

### Saving Pictures

Give the hub an address and it downloads the picture for you, under the same rules as `pluginFetch`: `allowedDomains`, secrets and sign-ins all apply. Show it with the `url` you get back:

```tsx
const result = await saveImage('my-plugin', `photo:${message.id}`, { url: message.mediaUrl });
if (result.ok) setPicture(result.image.url);
```

- PNG, JPEG, WebP and GIF are accepted. HEIC, the format an iPhone keeps its photos in, is not.
- The hub stores its own WebP copy: turned the right way up, at most 2160 pixels on the longest side, the first frame of an animation, and without the photo's details such as where it was taken.
- A key that already has a picture answers that picture and downloads nothing, even for a different address, so every display can ask for the same one. Pass `replace: true` to download again.
- Do not save the `url`. It can change; ask `listImages` for the current one.

### Storage Limits

| What | Limit per plugin |
|---|---|
| Data | 1 MB and 1,000 keys |
| Data saves and removals | 30 a minute |
| Pictures | 200 MB and 500 pictures. All plugins together share 1 GB |
| Pictures downloaded | 20 a minute |
| One picture | 15 MB and 50 megapixels before it is made smaller |

Nothing is deleted to make room. When a save is refused as `full`, remove what you no longer need.

| `code` | Meaning |
|---|---|
| `offline`, `failed` | The hub could not be reached, or it failed without a reason |
| `not-installed`, `no-permission` | The plugin is missing or switched off, or its manifest does not declare `"storage"` |
| `bad-key`, `bad-value` | The key or the value cannot be saved |
| `full`, `rate-limited`, `low-space` | Over a limit above, or the hub's card is nearly full |
| `conflict` | Another display saved first (`ifRevision` only) |
| `not-a-picture`, `too-big` | Not one of the accepted formats, damaged, or too large |
| `fetch-failed`, `secret-missing`, `auth-expired` | The picture could not be downloaded, a key is not filled in, or the sign-in has run out |

---

<!-- /unreleased -->
## Plugin Secrets

Plugins that need API keys or credentials declare them in the manifest's `secrets` array. Users configure the actual values through the editor UI. Secrets are stored on disk at `data/plugin-secrets/<pluginId>.json` (file mode `0600`, directory mode `0700`), outside the plugin's installation directory so plugin upgrades don't wipe them.

### Declaring Secrets

```json
{
  "secrets": [
    {
      "key": "api_key",
      "label": "API Key",
      "description": "Your API key from example.com. Get one at https://example.com/keys.",
      "required": true,
      "placeholder": "sk-..."
    },
    {
      "key": "webhook_url",
      "label": "Webhook URL",
      "description": "Optional webhook for push notifications.",
      "required": false
    }
  ]
}
```

### Secret Declaration Fields

| Field | Type | Required | Description |
|---|---|---|---|
| `key` | string | yes | Identifier for the secret. Alphanumeric, hyphens, and underscores only. Used in `{{key}}` placeholders. |
| `label` | string | yes | Display name shown in the editor. |
| `description` | string | no | Help text shown below the input field. |
| `required` | boolean | yes | When `true`, the editor shows a warning if this secret is not configured. |
| `placeholder` | string | no | Placeholder text for the input field. |

### Secrets API

| Endpoint | Method | Description |
|---|---|---|
| `/api/plugins/secrets/<pluginId>` | GET | Returns configured status per secret key (boolean, never raw values) |
| `/api/plugins/secrets/<pluginId>` | PUT | Set a secret (`{ key, value }`) |
| `/api/plugins/secrets/<pluginId>` | DELETE | Remove a secret (`{ key }`) |

The GET endpoint only returns whether each declared secret has a value configured; it never exposes the raw secret values. Setting a secret validates the key against the manifest's declarations; you cannot store arbitrary keys that aren't declared.

---

## Server-Side Auth

Some APIs need more than a static key: OAuth2 sign-in, token refresh, or a proprietary login flow. Plugins never run server-side code, so the manifest's optional `auth` field declares an adapter and the **host** runs the entire flow: sign-in UI, token exchange, storage, and refresh. The plugin's client code just calls `pluginFetch` as usual and the proxy injects a valid token.

Tokens are stored at `data/plugin-tokens/<pluginId>.json` (owner-only file permissions), outside the plugin's installation directory so plugin upgrades can't wipe a user's connection. Uninstalling a plugin deletes its tokens.

### Declaring an OAuth2 Adapter

```json
{
  "auth": {
    "type": "oauth2",
    "flow": "authorization_code",
    "authorizationUrl": "https://example.com/oauth/authorize",
    "tokenUrl": "https://example.com/oauth/token",
    "scopes": ["read"],
    "tokenPlacement": "header",
    "tokenTargetDomains": ["api.example.com"],
    "secrets": { "clientId": "client_id", "clientSecret": "client_secret" }
  }
}
```

| Field | Required | Type | Description |
|---|---|---|---|
| `flow` | yes | string | `"authorization_code"` (browser redirect, PKCE on by default), `"device_code"` (enter a code on another device, polled until approved), `"client_credentials"` (no user interaction; runs from configured secrets alone), or `"password"` (signs in with a username and password from configured secrets; see [Username and Password Sign-In](#username-and-password-sign-in)). |
| `authorizationUrl` | for `authorization_code` and `device_code` | string | Authorization endpoint. |
| `tokenUrl` | yes | string | Token endpoint. For the `password` flow, the address the username and password are posted to. |
| `revokeUrl` | no | string | Revocation endpoint called on disconnect. `revokeTokenType` picks which token to revoke (`"access_token"` default, or `"refresh_token"`). |
| `scopes` | yes | array | OAuth scopes to request; must contain at least one string, **including for `client_credentials`**, where a provider may genuinely need none. An empty array fails validation and the install is rejected, so pass whatever the provider treats as its default scope. The `password` flow is the one exception and accepts `[]`. `scopeSeparator` overrides the default space separator. |
| `pkce` | no | boolean | Default `true` for `authorization_code`. |
| `clientAuthentication` | no | string | How client credentials are sent to the token endpoint: `"body"` (default), `"header"`, or `"none"`. |
| `tokenPlacement` | yes | string | How the access token rides on proxy requests: exactly `"header"` (`Authorization: Bearer ...`) or `"query"`. `"query"` additionally requires a non-empty `tokenParamName`. |
| `tokenHeaderName` / `tokenPrefix` | no | string | For `"header"` placement, when the service wants something other than `Authorization: Bearer <token>`. `tokenHeaderName` names the header (for example `"X-Auth-Token"`) and `tokenPrefix` is the word before the token (for example `"Token"`); `""` sends the token alone. |
| `tokenTargetDomains` | yes | array | The subset of `allowedDomains` that receive the token; must be non-empty. Other allowed domains are proxied without it. |
| `extraAuthParams` / `extraTokenParams` | no | object | Extra key-value pairs appended to the authorization / token requests, for providers with non-standard parameters. `extraTokenParams` are sent on token refreshes too. |
| `tokenResponseTransform` | no | object | Dot paths for non-standard token responses (`accessTokenPath`, `refreshTokenPath`, `expiresInPath`, `expiresInUnit`). |
| `secrets` | yes | object | Which entries in the manifest's `secrets` array hold the OAuth client credentials: `{ "clientId": "<secret key>", "clientSecret": "<secret key>" }`. `clientId` is required and `clientSecret` is optional for public PKCE clients, but each one you name must match a `key` that actually appears in your `secrets` array. The `password` flow names `username` and `password` here instead, and its `clientId` is optional. |

Two rules catch people out at install time, because a manifest that breaks either is rejected outright rather than degraded:

- **`tokenTargetDomains` must be a verbatim subset of `allowedDomains`.** The check is an exact string match, so a wildcard entry like `*.example.com` in `allowedDomains` does **not** cover a `tokenTargetDomains` value of `api.example.com`. List the concrete host in both.
- **`scopes` must be non-empty**, even for `client_credentials`. Only the `password` flow may leave it empty.

### Username and Password Sign-In

For a service whose API signs in with the account's own username and password, declare the `password` flow. The household saves both as secrets and presses Connect; the host signs in, keeps the token, and signs in again by itself when the token runs out. The plugin never sees the password or the token, and needs no helper program beside the hub.

```json
{
  "secrets": [
    { "key": "username", "label": "Email", "required": true },
    { "key": "password", "label": "Password", "required": true }
  ],
  "allowedDomains": ["api.example.com"],
  "auth": {
    "type": "oauth2",
    "flow": "password",
    "tokenUrl": "https://api.example.com/oauth/token",
    "scopes": [],
    "tokenPlacement": "header",
    "tokenTargetDomains": ["api.example.com"],
    "secrets": { "username": "username", "password": "password" }
  }
}
```

By default this is the OAuth2 password grant: a form post of `grant_type=password`, `username`, `password` and `scope` (when `scopes` is not empty), plus `extraTokenParams` and the client id and secret when `secrets.clientId` is named.

| Field | Type | Description |
|---|---|---|
| `tokenRequestFormat` | string | `"form"` (default) or `"json"`. `"json"` is for login addresses that are not OAuth2: the host posts a JSON object holding only the username, the password, `extraTokenParams` and the client id when one is named. Use `tokenResponseTransform` to say where the token is in the answer. |
| `passwordFields` | object | The request's field names when they are not `username` and `password`, for example `{ "username": "userName" }`. |

How a sign-in is kept alive:

- With `"form"`, a refresh token in the answer is used first. If the service turns it down, or there is none, the host signs in again with the saved username and password.
- With `"json"`, the host always signs in again; a refresh token in the answer is not kept.
- When the service turns the username or password down (an OAuth refusal, or a plain 400, 401 or 403), the host forgets the sign-in and stops trying, so a changed password cannot lock the account. The plugin is then not connected, as before its first sign-in: requests go upstream without a token until the household fixes the saved keys and presses Connect again.

`tokenUrl` is a fixed address in the manifest, so this flow fits cloud services. A service the household runs at its own address cannot use it yet.

### The Garmin Adapter

Garmin Connect has no public OAuth endpoint, so the host ships a named adapter for its mobile SSO flow (email + password + optional one-time code). The complete declaration is:

```json
{
  "auth": { "type": "garmin" },
  "allowedDomains": ["connectapi.garmin.com", "connect.garmin.com"]
}
```

No URLs, scopes, or client credentials: the flow is fixed and implemented by the host. Two validation rules apply, and a manifest that breaks either is rejected at install time:

- The `auth` object must contain **only** `type` and, optionally, [`perPerson`](#a-sign-in-for-each-person). Any other field is treated as a misauthored manifest and fails validation.
- `allowedDomains` must include at least one `garmin.com` host, since token injection only fires on those and a plugin without one could never receive the token it asked for.

Tokens are injected as an `Authorization: Bearer` header on proxy requests to the plugin's `garmin.com` domains.

### A Sign-In for Each Person

Health and fitness accounts belong to a person, and a household often has several. Add `"perPerson": true` to `auth` and each family member can sign in to their own account, beside the shared one that belongs to nobody in particular:

```json
{ "auth": { "type": "garmin", "perPerson": true } }
```

It works with the Garmin adapter and with the `authorization_code` and `device_code` flows. The `client_credentials` and `password` flows sign in with the plugin's saved keys, which are the same for everyone, so a manifest that combines them is rejected. A hub from before this field existed rejects a Garmin manifest that has it, so raise `minAppVersion` when you add it.

The editor asks whose account a card shows and saves the answer in the card's config as `memberId`. It is absent when nobody is picked. Your plugin passes it on:

```tsx
const memberId = config.memberId as string | undefined;
const { connected } = await getAuthStatus('my-plugin', memberId);
const res = await pluginFetch('my-plugin', { url, memberId });
```

To say whose data a card shows, or to publish state for everyone, ask without a `memberId`. The answer then lists the whole family, in the household's order:

```json
{
  "connected": true,
  "members": [
    { "id": "6f1c...", "name": "Mia", "color": "#f472b6", "emoji": "🦊", "connected": true, "expiresAt": 1767225600000 },
    { "id": "b20e...", "name": "Dad", "color": "#60a5fa", "connected": false }
  ]
}
```

Three things to get right:

- **Key everything you keep by person.** The host keeps each person's saved answers apart, but `displayCache` keys and module-level variables are yours. A key like `my-plugin:data` shows one person's data on another's card; use `my-plugin:data:${memberId ?? ''}`.
- **Never fall back to the shared sign-in.** When somebody has not signed in, or has left the family, `getAuthStatus` says `connected: false` for them. Show "not connected" rather than asking again without the `memberId`.
- **The rate limit is still per plugin**, not per person. Several people's cards share the same 60 requests a minute.

Removing somebody from the family deletes their sign-ins.

### Connecting and Token Refresh

Users connect through the **Connection panel** the editor renders automatically for any plugin that declares `auth`. A plugin with a [custom config section](#custom-config-section) can place its own "Connect" button instead by calling `__HS_SDK__.startAuth(pluginId)` (editor-only), and any component can read `__HS_SDK__.getAuthStatus(pluginId)` to show connection-dependent UI.

On proxy requests to a `tokenTargetDomains` domain, the host injects the stored token and refreshes it transparently when expired. If the upstream still answers 401 after one refresh-and-retry, the proxy returns HTTP 401 with a structured body:

```json
{ "error": "auth_expired", "message": "Plugin authentication expired. Reconnect in the module settings." }
```

Plugins should surface this as a "reconnect" prompt rather than a generic fetch error.

When the stored sign-in is intact but the provider could not renew it right now (the provider is down, busy or unreachable), the proxy answers HTTP 503 instead:

```json
{ "error": "upstream_unavailable", "message": "Couldn't renew the sign-in right now. Try again in a few minutes." }
```

Treat that like any other outage: show "not updating" and try again on the next poll. Reconnecting would not help.

### Auth API Endpoints

| Endpoint | Method | Description |
|---|---|---|
| `/api/plugins/auth/<pluginId>/start` | POST | Begins the flow. Returns `{ authUrl, redirectUri }` for `authorization_code`, the device-code details for `device_code`, `{ status: "connected" }` for `client_credentials` and `password`, or (Garmin) accepts `{ email, password }` and may return `{ status: "mfa_required" }`. |
| `/api/plugins/auth/callback` | GET | Shared OAuth redirect target. The plugin ID travels in an HMAC-signed `state` parameter, so one callback URL serves every plugin. |
| `/api/plugins/auth/<pluginId>/poll` | PUT | Advances a pending flow: polls `device_code` approval, or (Garmin) submits `{ mfaCode }`. |
| `/api/plugins/auth/<pluginId>/status` | GET | Returns `{ connected, expiresAt? }`, and `members` for a plugin with a sign-in for each person. Never returns token values. |
| `/api/plugins/auth/<pluginId>/disconnect` | DELETE | Deletes stored tokens (and calls `revokeUrl` when declared). |

For a plugin with [a sign-in for each person](#a-sign-in-for-each-person), `start`, `poll`, `status` and `disconnect` take `?memberId=<id>` to act on that person's sign-in.

All endpoints except `status` require a valid editor session; `status` also accepts display requests so `getAuthStatus` works on the kiosk.

Plugins using an auth adapter should declare the `"oauth"` permission so the install preview discloses it.

---

## Plugin Events

Plugins can communicate with the host application through an event bus. Two-way traffic is allowed but asymmetric: plugins use `emit` to send commands to the host (navigate, refresh, log) and `on` to subscribe to read-only data channels the host publishes (weather, time-of-day). Plugins **cannot** publish to the subscription channels, those are write-only for the host.

#### Emitting Events

```tsx
const { emit } = window.__HS_SDK__;

// Navigate to the next screen
emit({ type: 'navigate', direction: 'next' });

// Navigate to a specific screen
emit({ type: 'navigate', direction: 'screen', screenIndex: 2 });

// Request a data refresh
emit({ type: 'refresh' });

// Log a message (appears in the browser console with [plugin] prefix)
emit({ type: 'log', level: 'info', message: 'Data loaded successfully' });
```

#### Event Types

| Type | Fields | Description |
|---|---|---|
| `navigate` | `direction`: `"next"`, `"prev"`, or `"screen"`; `screenIndex?`: number | Navigate between screens |
| `refresh` | none | Request the display to refresh its data |
| `log` | `level`: `"info"`, `"warn"`, or `"error"`; `message`: string | Log a message to the browser console |

Unknown event types are silently dropped. Event handlers are wrapped in try-catch to ensure a misbehaving plugin can never crash the host.

#### Subscribing to Host Events

Plugins can subscribe to data the host publishes through `window.__HS_SDK__.on(channel, handler)`. The call returns an unsubscribe function that you should call from your component's cleanup effect to avoid leaking handlers across plugin reloads.

```tsx
const { on } = window.__HS_SDK__;

useEffect(() => {
  const unsubscribe = on('weather.conditions', (event) => {
    // event: { condition, temp, units, icon, summary, humidity?, feelsLike? }
    console.log('Current weather:', event.condition, event.temp);
  });
  return unsubscribe;
}, []);
```

The subscription replays the **last cached value** immediately when you subscribe, so a plugin that mounts after the first weather fetch still sees the current state right away. If the host has never published to the channel yet, the handler simply waits for the next event.

**Channels:**

| Channel | Event shape | When it fires |
|---|---|---|
| `weather.conditions` | `{ condition, temp, units, icon, summary, humidity?, feelsLike? }` where `condition` is one of `clear`, `clouds`, `rain`, `drizzle`, `snow`, `thunderstorm`, `fog`, `wind` | Whenever the host's global weather provider returns a new fetch. The host also publishes from the editor's preview fetch so weather-aware plugins work in the editor preview, not just on the display. |
| `weather.alerts` | `{ alerts: Array<{ headline, severity, event, expires? }> }` where `severity` is `minor`, `moderate`, `severe`, or `extreme` | Whenever the weather provider returns alerts. An empty array is published when alerts clear. |
| `time.period` | `{ period: 'morning' \| 'afternoon' \| 'evening' \| 'night', hour, timezone }` | On the display side at each period transition (4×/day), not every hour. |

Handlers run in insertion order and are isolated from each other, an exception thrown by one handler does not prevent later handlers from running. The host never pushes an event back to `emit`, so plugins cannot use the subscription API to hear their own messages.

---

## Plugin Lifecycle

### Install

1. The tarball is downloaded from the registry's `downloadUrl`
2. Its SHA-256 hash is verified against the registry entry
3. The tarball is extracted to `data/plugins/<pluginId>/`
4. The `manifest.json` is validated
5. An entry is added to `data/plugins/installed.json` with `enabled: true`
6. On the next page load or plugin reload, the bundle is fetched and executed

### Update

1. The new version's tarball is downloaded and verified
2. Files are extracted over the existing plugin directory
3. The `installed.json` entry is updated with the new version and `previousVersion` is set to the old version
4. On the next load, the plugin loader detects `previousVersion` and runs config migrations
5. **Config migrations** apply in version order:
   - `renames`: move config values from old keys to new keys
   - `defaults`: set default values for newly added config keys
   - After explicit migrations, a deep merge with `defaultConfig` adds any remaining new keys
6. After successful migration, `previousVersion` is cleared via PATCH. If migration fails, it retries on the next load.

### Config Migrations

Declare migrations in the manifest keyed by the version that *introduces* the change. If you rename a field in 1.1.0, key that migration `"1.1.0"`:

```json
{
  "configMigrations": {
    "1.1.0": {
      "renames": { "oldFieldName": "newFieldName" },
      "defaults": { "newFeatureEnabled": true }
    },
    "1.2.0": {
      "defaults": { "anotherNewField": "default-value" }
    }
  }
}
```

Updating runs every migration keyed above the version the user is coming from, up to and including the version being installed, in ascending order, followed by a deep merge with the new `defaultConfig`. In the example above, someone updating from 1.0.0 to 1.2.0 gets the 1.1.0 entry and then the 1.2.0 entry. Someone already on 1.1.0 gets only the 1.2.0 entry.

You do not need an entry for every release, only for the ones that change your config shape. Users coming from a version with no entry of its own are still caught: someone on 1.0.1 updating to 1.1.0 gets the 1.1.0 migration just like someone on 1.0.0 does.

Getting the key wrong is worth avoiding carefully, because the symptom is inconsistent rather than obvious. A migration keyed one version too low is skipped for people taking the update that ships it, but still runs for people who skip past that version later. Those two groups then end up with differently shaped configs.

### Enable / Disable

Plugins can be enabled or disabled without uninstalling. Disabled plugins remain on disk but are skipped during the loading sequence. Toggle via:

```
PATCH /api/plugins/install
{ "pluginId": "my-plugin", "enabled": false }
```

### Uninstall

1. Every module instance of the plugin's type is removed from `config.json`, on every screen of every display, in one atomic write. If that write fails, the uninstall stops there and nothing else is touched
2. All plugin secrets are deleted from `data/plugin-secrets/<pluginId>.json`
3. Stored auth tokens at `data/plugin-tokens/<pluginId>.json` and each person's in `data/plugin-member-tokens.json` are deleted, along with any half-finished sign-in flow
4. The plugin directory `data/plugins/<pluginId>/` is removed
5. The entry is removed from `data/plugins/installed.json`
<!-- unreleased: plugin storage -->
   Everything the plugin saved in `data/plugin-data/<pluginId>/` is deleted next. If there was anything, a backup is made first. It holds the data and not the pictures
<!-- /unreleased -->
6. The module is unregistered from the module registry and Zustand store, and the plugin's shared-state keys are cleared

### Restore

A backup carries each plugin's folder (packed as an install takes it, up to 50 MB, smallest first while the whole backup stays under the 100 MB a restore accepts), its record and its plugin-level settings; secrets and tokens travel only in the credentials section. On restore each folder runs the install checks, `minAppVersion` included. One that passes replaces the installed copy at the backup's version, with no `previousVersion`. One that fails, or one the backup lists without its folder, keeps the hub's copy if there is one, with the backup's settings and on/off state; `previousVersion` is set to the backup's version when the hub's copy is newer, so migrations run. Otherwise it goes on `awaiting`, as does the module type of any plugin card on the restored screens with no plugin behind it. A restore never uninstalls anything.
<!-- unreleased: plugin storage -->

What a plugin saved with `setData` is in every backup, and a restore puts it back as it was. Its pictures are only in a backup made with pictures. A restore adds the pictures it holds and never takes away one the hub already has.
<!-- /unreleased -->

---

## Host Settings

Plugins can read the host's display configuration via `getHostSettings()`. This returns a snapshot of the current settings, which updates when the config changes.

```tsx
const { getHostSettings } = window.__HS_SDK__;

const settings = getHostSettings();
// {
//   timezone: "America/New_York",
//   units: "imperial",
//   latitude: 40.7128,
//   longitude: -74.0060,
//   displayWidth: 1080,
//   displayHeight: 1920,
//   appVersion: "0.19.1"
// }
```

This is useful for plugins that need to adapt to the user's location, timezone, unit preferences, or display dimensions without requiring separate configuration.

---

## Security Model

### Domain Allowlisting

Every plugin must declare the external domains it needs to reach in `allowedDomains`. The proxy rejects any request to a domain not on this list. Wildcard prefixes (`*.example.com`) match the domain itself and all subdomains.

A plugin with an empty or missing `allowedDomains` array cannot make any proxy requests.

### LAN access (`localNetwork`)

By default, the plugin proxy hardens itself against SSRF by rejecting any URL whose hostname is `localhost` or resolves to a private (`10/8`, `172.16/12`, `192.168/16`), loopback (`127/8`, `::1`), link-local (`169.254/16`, `fe80::/10`), IPv6 unique-local (`fc00::/7`) or unspecified (`0.0.0.0`, `::`) address, or to the shared range carriers and VPNs such as Tailscale use (`100.64.0.0/10`). An IPv4 address inside an IPv6 one (`::ffff:`, the older `::a.b.c.d` form, or the NAT64 prefix `64:ff9b::/96`) is judged as that IPv4 address, so a public one still works over NAT64. This protects routers, internal admin pages, and the host machine itself from a malicious or buggy plugin.

Plugins that legitimately need to talk to a LAN device (a Hue bridge, Home Assistant, a Plex server, a smart printer, etc.) must declare the `"localNetwork"` permission. With it, the proxy applies a relaxed check.

**Allowed** once the user has consented by installing a plugin that declares the permission:

- RFC1918 private ranges (`10/8`, `172.16/12`, `192.168/16`) and `.local` mDNS names
- Link-local / APIPA (`169.254/16`), IPv6 unique-local (`fc00::/7`) and IPv6 link-local (`fe80::/10`)
- The carrier and VPN shared range (`100.64.0.0/10`), where a device reached over Tailscale lives
- Loopback (`127.0.0.0/8`, `::1`), which single-box installs need when Home Assistant and Home Screens run on the same machine

**Still blocked regardless of the permission:**

- Cloud metadata endpoints (`169.254.169.254`, `fd00:ec2::254`)
- The unspecified addresses (`0.0.0.0`, `::`) and empty or invalid hostnames

Only `http` and `https` schemes are permitted, and every address the hostname resolves to is re-checked against that blocklist. The address the hub then connects to is checked again at connect time, on every redirect hop too, so a DNS server that answers the check and the connection differently still fails, with HTTP 403 and "resolves to a blocked address".

```json
{
  "permissions": ["network", "localNetwork"],
  "allowedDomains": ["hue-bridge.local", "192.168.1.50"]
}
```

The `"*"` wildcard in `allowedDomains` is treated as "any LAN host" and **requires** the `localNetwork` permission, the proxy returns HTTP 403 otherwise. Plugins without `localNetwork` can still use specific public-domain entries in `allowedDomains` as before; the strict SSRF check applies to those. Listing a home-network address in `allowedDomains` does not stand in for the permission: without `localNetwork` the request is refused with HTTP 403 and a message saying the address is on the home network and needs the `localNetwork` permission.

### Secret Isolation

Each plugin's secrets are stored in its own file at `data/plugin-secrets/<pluginId>.json` (directory `0700`), separate from other plugins and the main app's secrets. The file lives outside the plugin's installation directory so it survives upgrades. A plugin can only access secrets that are declared in its own manifest. The secrets API validates every key against the manifest before allowing reads or writes.

Secret values are never sent to the client. The proxy resolves `{{placeholder}}` templates server-side and only the final HTTP response reaches the browser.

### Bundle Execution

Plugin bundles execute in the browser's main thread via inline `<script>` injection. They share the same JavaScript context as the host application. The host reads the plugin's exports from `window.__HS_PLUGIN__` immediately after execution and then cleans up the global.

Plugins have access to the full browser environment but should only interact with the host through the documented SDK (`window.__HS_SDK__`). The `permissions` field in the manifest is mostly informational, `"network"`, `"secrets"`, `"events"`, and `"storage"` exist for transparency so users see at a glance what a plugin does. The exception is `"localNetwork"`, which **is runtime-enforced**: without it, the proxy rejects URLs that resolve to RFC1918, mDNS, link-local, or loopback addresses. See [LAN access (`localNetwork`)](#lan-access) below.<!-- unreleased: plugin storage --> `"storage"` is enforced too: the hub keeps data and pictures only for a plugin that declares it.<!-- /unreleased -->

### Rate Limiting

The proxy enforces a per-plugin rate limit of 60 requests per minute. Plugins with the `localNetwork` permission get a higher limit of 240 requests per minute, they target self-hosted services on your own LAN (like Home Assistant), where frequent polling is the norm and there is no third-party API to protect. The standard limit prevents a misbehaving plugin from overwhelming external APIs or the server itself.

### Integrity Verification

Plugins installed from the registry are verified via SHA-256 checksums. The download hash must match the hash recorded in the registry entry. If verification fails, the plugin is not installed.

### Plugin ID Sanitization

Plugin IDs are sanitized to contain only alphanumeric characters, hyphens, and underscores. This prevents directory traversal attacks when constructing filesystem paths for plugin data.

---

## Registry Format

The plugin registry is a JSON file hosted on GitHub. It lists all available plugins with their metadata and version history.

```json
{
  "schemaVersion": 1,
  "lastUpdated": "2026-03-20T12:00:00Z",
  "plugins": [
    {
      "id": "my-plugin",
      "name": "My Plugin",
      "description": "A brief description.",
      "author": "Author Name",
      "repo": "https://github.com/author/my-plugin",
      "license": "MIT",
      "category": "Personal",
      "tags": ["utility", "data"],
      "icon": "sparkles",
      "verified": true,
      "permissions": ["network", "secrets"],
      "channel": "stable",
      "screenshots": [{ "src": "https://raw.githubusercontent.com/author/my-plugin/main/screenshots/wall.png", "caption": "On a portrait wall" }],
      "versions": [
        {
          "version": "1.0.0",
          "minAppVersion": "0.18.0",
          "releaseDate": "2026-03-15",
          "downloadUrl": "https://github.com/author/my-plugin/releases/download/v1.0.0/plugin.tar.gz",
          "sha256": "abc123...",
          "changelog": "Initial release."
        }
      ]
    }
  ]
}
```

### Version Entry Fields

| Field | Type | Required | Description |
|---|---|---|---|
| `version` | string | yes | Semver version string |
| `minAppVersion` | string | yes | Minimum Home Screens version required |
| `releaseDate` | string | yes | ISO 8601 date string |
| `downloadUrl` | string | yes | URL to the `.tar.gz` archive |
| `sha256` | string | yes | SHA-256 hash of the archive for integrity verification |
| `changelog` | string | no | Human-readable changelog for this version |
| `channel` | string | no | `"stable"` (default) or `"beta"`. Lets a stable plugin ship one beta build (e.g. `1.2.0-beta.1`) without changing the plugin's own channel. |

The `verified` flag on a registry plugin indicates it has been reviewed. A `channel` on the plugin entry itself (not just a version) marks the whole plugin as beta, it's hidden from Browse unless the user opts in, regardless of which version is newest. The registry is cached server-side for 5 minutes.

`screenshots` is optional and only used by the plugin's page on [homescreens.dev/plugins](https://homescreens.dev/plugins), which also shows your repository's README. The app itself ignores it.

### Getting listed

Open [homescreens.dev/plugins/submit](https://homescreens.dev/plugins/submit) and paste your GitHub repository. It checks, in your browser, that the repository is public, has a valid `manifest.json` at its root, and has a latest release with `plugin.tar.gz` attached. GitHub does not let a web page read release files, so paste the file's SHA-256 as well (`shasum -a 256 plugin.tar.gz` on a Mac, `sha256sum plugin.tar.gz` on Linux). **Open the request on GitHub** then opens an issue on `home-screens/home-screens-plugins`, sent from your own account, with the registry entry filled in for review.

---

## File Layout

Installed plugins live under `data/plugins/`. Plugin secrets are stored separately under `data/plugin-secrets/` so they survive a plugin update, which replaces the plugin's folder, and never sit beside the bundle. Uninstalling the plugin deletes them:

```
data/plugins/
  installed.json                 # Registry of all installed plugins
  my-plugin/
    manifest.json                # Plugin manifest
    dist/
      bundle.js                  # IIFE JavaScript bundle
  another-plugin/
    manifest.json
    dist/
      bundle.js

data/plugin-secrets/             # Mode 0700, separate from the bundles
  my-plugin.json                 # Per-plugin secret store (never committed)
  another-plugin.json
```

The `installed.json` file tracks installation state:

```json
{
  "schemaVersion": 1,
  "plugins": [
    {
      "id": "my-plugin",
      "version": "1.0.0",
      "installedAt": "2026-03-15T10:30:00.000Z",
      "enabled": true,
      "moduleType": "my-widget"
    }
  ]
}
```

After a restore it may also hold `awaiting`: plugins the restored setup uses that the hub could not put back, each `{ moduleType, id?, name?, version?, source?, channel?, externalUrl?, settings? }` (only `moduleType` is certain). Installing a plugin with that id, or failing that that module type, takes its row off.

---

## Resources

- [Plugin Template](https://github.com/home-screens/home-screens-plugin-template), starter repo with manifest, build config, and dev mode scripts. Clone this to create a new plugin.
- [Standings Plugin](https://github.com/home-screens/home-screens-plugin-standings), fully functional example plugin extracted from a built-in module. Demonstrates API proxy, custom config sections, multiple views, and config migrations.
