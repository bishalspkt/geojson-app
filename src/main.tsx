import React from 'react';
import ReactDOM from 'react-dom/client';
import App from '@/app/App';
import { ErrorBoundary } from '@/components/error-boundary';
import { registerBuiltinExtensions } from '@/extensions';
import { parseEmbedParams } from '@/integrations/embed/params';
import { useSettingsStore } from '@/state/settings-store';
// Self-hosted variable fonts (only the unicode ranges a page uses are downloaded).
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/dm-sans/wght.css';
import './index.css';

// Bootstrap order matters: parse the URL config and seed the settings store
// BEFORE the first render so the map initialises with the right theme.
const embedConfig = parseEmbedParams();
if (embedConfig.enabled) {
  useSettingsStore.getState().setSettings({
    theme: embedConfig.theme,
    projection: embedConfig.projection,
  });
}

registerBuiltinExtensions();

/** Panels and overlays recover on their own; this shows when the shell itself broke. */
const crashed = (
  <div role="alert" className="fixed inset-0 flex flex-col items-center justify-center gap-2 bg-background p-6 text-center text-foreground">
    <p className="font-heading text-sm font-extrabold">geojson.app stopped working</p>
    <p className="text-xs text-muted-foreground">Something unexpected went wrong. Reload the page to start again.</p>
    <button
      type="button"
      onClick={() => window.location.reload()}
      className="mt-1 rounded-xl bg-primary px-3.5 py-2 text-xs font-bold text-primary-foreground"
    >
      Reload
    </button>
  </div>
);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary name="app" fallback={crashed}>
      <App embedConfig={embedConfig} />
    </ErrorBoundary>
  </React.StrictMode>,
);
