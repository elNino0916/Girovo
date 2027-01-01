// A touch of haptic feedback, in the Android app only: the system's own
// effects (DevicePlugin.haptic), so they follow the phone's touch-feedback
// setting. "confirm" when a transfer went through, "reject" when it did not,
// "threshold" when a pull has gone far enough to refresh. The iPhone's
// controls (components/ui/ios.tsx) add "select", iOS's tick for a choice.

import { IS_ANDROID } from '@/lib/platform';

export function haptic(kind: 'confirm' | 'reject' | 'threshold' | 'select'): void {
  if (IS_ANDROID) window.girovoMobile?.haptic(kind);
}
