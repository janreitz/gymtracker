import * as React from 'react';

// Prevents the screen from auto-locking while `active`. This exists for one
// specific, otherwise-unfixable problem: once the screen locks, Chrome
// throttles (and eventually fully suspends) JS execution in the now-hidden
// tab, so BLE notifications from the heart rate monitor stop being
// processed even though the underlying GATT connection itself survives -
// see useHeartRateMonitor.ts. Requesting a wake lock keeps the screen (and
// so the page) foregrounded, which sidesteps that throttling entirely
// rather than trying to work around it after the fact.
//
// Native Wake Lock API, no dependency - matches how useHeartRateMonitor
// itself is hand-rolled against raw Web Bluetooth rather than a wrapper.
//
// Limits worth knowing: this only stops the *automatic* screen-timeout
// lock - a manual press of the power button still suspends everything (an
// OS-level guarantee no page can override), and it only runs while `active`
// is true, since holding it indefinitely would just drain the battery for
// no reason.
export function useWakeLock(active: boolean) {
  const sentinelRef = React.useRef<WakeLockSentinel | null>(null);

  React.useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;

    let cancelled = false;

    const acquire = async () => {
      try {
        const sentinel = await navigator.wakeLock.request('screen');
        if (cancelled) {
          // `active` flipped false (or the effect re-ran) while the
          // request was in flight - release immediately rather than
          // leaking it.
          sentinel.release().catch(() => {});
          return;
        }
        sentinelRef.current = sentinel;
      } catch {
        // Common and not actionable from here: the browser declined it
        // (page not visible yet, battery saver, etc.) - the
        // visibilitychange listener below retries once the page is
        // visible again.
      }
    };

    acquire();

    // A wake lock is released automatically whenever the page goes
    // hidden (screen off, tab switched away) - re-request it once the
    // page is visible again, e.g. after a brief app-switch mid-run.
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && !sentinelRef.current) {
        acquire();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      sentinelRef.current?.release().catch(() => {});
      sentinelRef.current = null;
    };
  }, [active]);
}
