// The phone runtime: everything the Android app adds to the page before the
// app itself starts (scripts/build-mobile.mjs bundles this; app/layout.tsx
// loads it in the Android build only).
//
//  - mobile/server: the route handlers, answering the page's /api calls from
//    a worker of their own (mobile-server.js, started by ./bridges/server)
//  - mobile/bridges: what the desktop shell provides the page (saving files,
//    PDFs), and what only a phone has (the back gesture, Material You)
//
// window.girovoMobile (types/mobile-window.d.ts) is how the page reaches the
// Android-only parts; lib/client-api.ts waits for it before its first call.

import { IS_IOS } from '../lib/platform.ts';
import { MOBILE_READY_EVENT } from '../lib/runtime-ready.ts';
import { startAppearance } from './bridges/appearance';
import { installBack } from './bridges/back';
import * as biometric from './bridges/biometric';
import { revealWhenReady } from './bridges/boot';
import { installFiles, shareFile } from './bridges/files';
import { chooseSaving, integrity } from './bridges/integrity';
import * as plus from './bridges/plus';
import * as review from './bridges/review';
import * as categories from './bridges/categories';
import { installGemma } from './bridges/gemma';
import { installPress } from './bridges/press';
import { installRipple } from './bridges/ripple';
import { startPhoneServer } from './bridges/server';
import { installSheetDrag } from './bridges/sheet-drag';
import { installTabs } from './bridges/tabs';
import { startTelemetry } from './bridges/telemetry';
import { installUpdates, playUpdate } from './bridges/updates';
import { Buffer } from 'buffer';
import { syncClock } from '../lib/clock.ts';
import { GirovoBackground, GirovoClock, GirovoDevice, GirovoDocScanner, GirovoGlance, GirovoLaunch, GirovoNano, GirovoScanner, GirovoText, GirovoWidget } from './native';

/** Android AICore in Google Play: Play opens the https link as its own page. */
const AICORE_IN_PLAY = 'https://play.google.com/store/apps/details?id=com.google.android.aicore';

// First, so a failure in what follows is reported too.
startTelemetry();
// The time by the PTB's servers, not the phone's clock alone (lib/clock.ts). Never waited for.
void syncClock(() => GirovoClock.samples().then((r) => r.samples));
// The server next: its start reads the saved files while the bridges set up.
const { ready } = startPhoneServer();
installFiles();
installBack();
installSheetDrag();
if (IS_IOS) installPress();
installRipple(!IS_IOS);
const updates = installUpdates();
review.startReview();
const appearance = startAppearance();

window.girovoMobile = {
  ready,
  share: shareFile,
  biometric: {
    state: biometric.state,
    enrolled: biometric.enrolled,
    isOn: biometric.isOn,
    enroll: biometric.enroll,
    seal: biometric.seal,
    unlock: biometric.unlock,
    profileEnroll: biometric.profileEnroll,
    profileUnlock: biometric.profileUnlock,
    profileForget: biometric.profileForget,
    profileRefused: biometric.profileRefused,
    forget: biometric.forget,
    forgetLinked: biometric.forgetLinked,
  },
  categories: {
    status: categories.status,
    onStatus: categories.onStatus,
    download: categories.download,
    progress: categories.progress,
    onProgress: categories.onProgress,
  },
  playUpdate,
  integrity,
  chooseSaving,
  // Girovo Plus (lib/plus.ts): Play Billing in the Play build, "free" in the GitHub build.
  plus: {
    status: plus.status,
    onChange: plus.onChange,
    buy: plus.buy,
    manage: plus.manage,
    setIcon: plus.setIcon,
    ownerInfo: plus.ownerInfo,
    setOwnerKey: plus.setOwnerKey,
    clearOwnerKey: plus.clearOwnerKey,
    openGitHub: plus.openGitHub,
  },
  // Google Play's rating card, after a good moment (lib/play-review.ts): the Play build only.
  review: { note: review.note },
  // "Frag deine Umsätze": one question to Gemini Nano (lib/nano-ask.ts builds and reads it).
  ask: (system, text, maxTokens) => GirovoNano.prompt({ system, text, maxTokens }).then((r) => r.text, () => null),
  // What the other devices of a sync group call this phone.
  deviceName: () => GirovoDevice.deviceName().then((r) => r.name, () => null),
  // Where Nano is missing or too old: AICore's page in Google Play, to update it. On the iPhone, Einstellungen (Apple Intelligence).
  openAICore: () => (IS_IOS ? GirovoDevice.openSettings() : GirovoDevice.openExternal({ url: AICORE_IN_PLAY })).catch(() => {}),
  approval: {
    hold: (texts) => GirovoDevice.holdForApproval(texts).then((r) => r.held, () => false),
    release: () => GirovoDevice.releaseApproval().catch(() => {}),
    app: (packages) => GirovoDevice.approvalApp({ packages: [...packages] }).then((r) => r.package ?? null, () => null),
    open: (packages) => GirovoDevice.openApprovalApp({ packages: [...packages] }).then(() => true, () => false),
  },
  docScanner: {
    scan: (opts = {}) => GirovoDocScanner.scan(opts).then(
      (r) => {
        if (r.canceled) return { canceled: true as const };
        const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
        const pages = (r.pages ?? []).map((data, i) =>
          new File([Buffer.from(data, 'base64')], `Scan-${stamp}-${i + 1}.jpg`, { type: 'image/jpeg' }));
        if (!pages.length) return { failed: true as const };
        const pdf = r.pdf ? new File([Buffer.from(r.pdf, 'base64')], `Scan-${stamp}.pdf`, { type: 'application/pdf' }) : undefined;
        return pdf ? { pages, pdf } : { pages };
      },
      (err: { code?: string }) => (err?.code === 'unavailable' ? { unavailable: true as const } : { failed: true as const }),
    ),
  },
  readText: async (image) => {
    const data = Buffer.from(await image.arrayBuffer()).toString('base64');
    return GirovoText.recognize({ data }).then(
      (r) => ({
        text: r.text ?? '',
        lines: (r.lines ?? []).map((l) => ({
          text: l.text ?? '',
          box: l.box?.length === 4 ? [l.box[0], l.box[1], l.box[2], l.box[3]] as [number, number, number, number] : undefined,
        })),
        width: r.width ?? 0,
        height: r.height ?? 0,
      }),
      (err: { code?: string }) => (err?.code === 'unavailable' ? { unavailable: true as const } : null),
    );
  },
  // "Neue Umsätze melden" (lib/background-check.ts): the secret, the job, the permission.
  background: {
    secret: () => GirovoBackground.secret().then((r) => r.secret, () => null),
    schedule: (on) => GirovoBackground.schedule({ on }).then((r) => r.scheduled, () => false),
    notifications: () => GirovoBackground.notifications().then((r) => r.allowed, () => false),
    requestNotifications: () => GirovoBackground.requestNotifications().then((r) => r.allowed, () => false),
    // iOS may leave a check out for days: expected bookings are planned with it ahead.
    plan: IS_IOS ? (channel, notices) => GirovoBackground.plan({ channel, notices }).then(() => {}, () => {}) : undefined,
  },
  // The home screen widget: the Gesamtsaldo, hidden until tapped (BalanceWidget.java).
  widget: {
    update: (amount, stamp, title) => GirovoWidget.update({ amount, stamp, title }).then((r) => r.stored, () => false),
    clear: () => GirovoWidget.clear().catch(() => {}),
  },
  // Siri and the Apple Watch: the iPhone app's (GlancePlugin.swift).
  glance: IS_IOS ? {
    state: () => GirovoGlance.state().catch(() => null),
    setOn: (on) => GirovoGlance.setOn({ on }).then((r) => r.on === on, () => false),
    update: (snapshot) => GirovoGlance.update(snapshot).then((r) => r.stored, () => false),
    clear: () => GirovoGlance.clear().then(() => {}, () => {}),
  } : undefined,
  // The iPhone's tab bar is iOS's own (TabBar.swift).
  tabs: IS_IOS ? installTabs() : undefined,
  // "Screenshots sperren": the iPhone app's (ScreenGuard.swift). Android leaves screenshots to the user.
  screenshots: IS_IOS ? {
    state: () => GirovoDevice.secure().catch(() => ({ supported: false, secure: false })),
    block: (on) => GirovoDevice.setSecure({ secure: on }).then(() => true, () => false),
  } : undefined,
  launch: {
    on: (fn) => {
      const handle = GirovoLaunch.addListener('launch', fn);
      return () => void handle.then((h) => h.remove());
    },
    readShared: async (uri, mime) => {
      const file = await GirovoLaunch.readShared({ uri, mime });
      return new File([Buffer.from(file.data, 'base64')], file.name, { type: file.mime ?? '' });
    },
  },
  pdfPages: async (pdf) => {
    const data = Buffer.from(await pdf.arrayBuffer()).toString('base64');
    const { pages } = await GirovoLaunch.renderPdf({ data });
    return pages.map((page) => new Blob([Buffer.from(page, 'base64')], { type: 'image/png' }));
  },
  scanner: {
    scan: () => GirovoScanner.scan().then(
      (r) => (r.canceled ? { canceled: true as const } : { value: r.value ?? '' }),
      (err: { code?: string }) => (err?.code === 'unavailable' ? { unavailable: true as const } : { failed: true as const }),
    ),
  },
  haptic: (kind) => {
    void GirovoDevice.haptic({ kind }).catch(() => {});
  },
};
// Girovo AI's model, under the desktop shell's name: Gemini Nano 4 or Girovo's own download (bridges/gemma.ts).
window.electronGemma = installGemma();
window.dispatchEvent(new Event(MOBILE_READY_EVENT));

void revealWhenReady([ready, appearance, updates]);
