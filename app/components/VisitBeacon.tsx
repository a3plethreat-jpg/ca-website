"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/**
 * Anonymous page-view beacon for the ca-visitor-monitor Cloudflare Worker.
 * No cookies, no personal data: the worker keeps only a daily-rotating hash, never the IP.
 * Set NEXT_PUBLIC_VISIT_BEACON_URL="" to switch it off.
 */
const BEACON =
  process.env.NEXT_PUBLIC_VISIT_BEACON_URL ?? "https://ca-visitor-monitor.a3plethreat.workers.dev/hit";

export default function VisitBeacon() {
  const path = usePathname();
  useEffect(() => {
    if (!BEACON || navigator.doNotTrack === "1") return;
    try {
      // text/plain keeps this a "simple" request (no CORS preflight)
      navigator.sendBeacon(BEACON, new Blob([JSON.stringify({ p: path, r: document.referrer })], { type: "text/plain" }));
    } catch {
      /* analytics must never break the page */
    }
  }, [path]);
  return null;
}
