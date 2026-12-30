'use client';

import { FintsProvider, useFints } from '@/components/FintsProvider';
import { Login } from '@/components/Login';
import { TanMethodPicker } from '@/components/TanMethodPicker';
import { TanWaitOverlay } from '@/components/TanWaitOverlay';
import { Dashboard } from '@/components/Dashboard';
import { ModuleAsk } from '@/components/modules/ModuleAsk';
import { ModuleBroker } from '@/components/modules/ModuleBroker';
import { Toasts } from '@/components/Toasts';
import { Statement } from '@/components/Statement';
import { UpdateLayer } from '@/components/updates/UpdateNotices';
import { TelemetryErrors } from '@/components/telemetry/TelemetryErrors';
import { trackUsage } from '@/components/telemetry/usage';
import { ChannelConsentGuard } from '@/components/telemetry/NightlyUsage';
import { useDemo } from '@/components/demo/demo-mode';
import { Intro } from '@/components/shell/Intro';
import { NewInSeven } from '@/components/NewInSeven';
import { OFFICIAL } from '@/lib/edition';
import { FloatingScrollbars } from '@/components/shell/FloatingScrollbars';
import { ResetLeftNotice } from '@/components/settings/ResetApp';
import { SecretLostNotice } from '@/components/SecretLostNotice';
import { ClockNotice } from '@/components/ClockNotice';
import { checkTerms, rereadTermsAtNextLogin } from '@/lib/terms';
import { lazy, Suspense, useEffect, type ReactNode } from 'react';

// Girovo without a bank (components/demo): loaded only when the demo starts.
const DemoProvider = lazy(() => import('@/components/demo/DemoProvider'));

export default function Page() {
  const demo = useDemo();
  const app = <AppLayers />;
  // The demo is another session altogether: the real provider unmounts (it
  // sat at the login screen) and comes back fresh when the demo ends.
  return demo
    ? <Suspense fallback={null}><DemoProvider>{app}</DemoProvider></Suspense>
    : <FintsProvider>{app}</FintsProvider>;
}

function AppLayers(): ReactNode {
  return (
    <>
      {/* Only the printable Kontoauszug/receipt sheet should reach paper —
          everything else is app chrome that a PDF export shouldn't include.
          Every interactive layer therefore lives in here: the dashboard
          mounts its own (Überweisung, Geld anfordern, Mitteilungen, the
          palette, the session warning, Tastenkürzel), and the primitives
          render overlays in place rather than portalling them out. */}
      <div className="print:hidden">
        <App />
        <TanWaitOverlay />
        {/* Desktop app only: the update dialog, on every screen — before
            the login is the best time to update. */}
        <UpdateLayer />
        <Toasts />
        {/* Desktop app only: a module a feature needs, offered. */}
        <ModuleAsk />
        {/* Desktop app only: what Girovo answers a module that asks for data. */}
        <ModuleBroker />
        {/* Desktop app only: the page's uncaught errors, reported. */}
        <TelemetryErrors />
        {/* A usage consent that came with the Nightly channel ends when the copy is back on Stabil. */}
        <ChannelConsentGuard />
        {/* Desktop app only, once: a reset that could not delete everything, even at the start after it. */}
        <ResetLeftNotice />
        {/* Desktop app only: this computer's secret is kept and does not open. */}
        <SecretLostNotice />
        <ClockNotice />
        {/* Once: the first start, and the first start of Girovo 6. */}
        <Intro />
        {/* Once after the update to Girovo 7, over the first Übersicht. */}
        {/* Girovo's own news: not a source build's. */}
        {OFFICIAL && <NewInSeven />}
        {/* The desktop's scrollbars, drawn over the content (not on Android). */}
        <FloatingScrollbars />
      </div>
      <Statement />
    </>
  );
}

function App() {
  const { view } = useFints();
  // Usage (with the user's yes): which screen is up. The dashboard reports its tabs itself.
  useEffect(() => {
    if (view !== 'dashboard') trackUsage('screen_viewed', { screen: view });
  }, [view]);
  // The terms of use: whether girovo.de has newer ones, for the next login.
  useEffect(() => { void checkTerms(); }, []);
  useEffect(() => { if (view === 'dashboard') rereadTermsAtNextLogin(); }, [view]);
  if (view === 'dashboard') return <Dashboard />;
  if (view === 'tanmethod') return <TanMethodPicker />;
  return <Login />;
}
