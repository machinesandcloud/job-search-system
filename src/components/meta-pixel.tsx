"use client";

import Script from "next/script";
import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { META_PIXEL_ID, captureFbclid, trackMeta } from "@/lib/meta-pixel-client";

/**
 * Loads the Meta Pixel when NEXT_PUBLIC_META_PIXEL_ID is set; renders nothing otherwise.
 * The base snippet fires the first PageView; later client-side route changes fire their own.
 */
export function MetaPixel() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const search = searchParams?.toString() || "";
  const lastUrl = useRef<string | null>(null);

  useEffect(() => {
    if (!META_PIXEL_ID) return;
    captureFbclid(search);
    const url = `${pathname}?${search}`;
    if (lastUrl.current === null) {
      lastUrl.current = url; // initial PageView comes from the base snippet
      return;
    }
    if (lastUrl.current === url) return;
    lastUrl.current = url;
    trackMeta("PageView");
  }, [pathname, search]);

  if (!META_PIXEL_ID) return null;

  const pixelId = JSON.stringify(META_PIXEL_ID);
  return (
    <Script id="meta-pixel" strategy="afterInteractive">
      {`!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init',${pixelId});fbq('track','PageView');`}
    </Script>
  );
}
