"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";

// Red bends sideways, blue bends vertically, and the flat grey middle leaves content undistorted.
function lens(width: number, height: number): string {
  const edge = 14;
  return "data:image/svg+xml," + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">` +
    `<defs><linearGradient id="x"><stop stop-color="#f00"/><stop offset="1" stop-color="#000"/></linearGradient>` +
    `<linearGradient id="y" x2="0" y2="1"><stop stop-color="#00f"/><stop offset="1" stop-color="#000"/></linearGradient>` +
    `<filter id="b"><feGaussianBlur stdDeviation="7"/></filter></defs>` +
    `<rect width="100%" height="100%" fill="url(#x)"/>` +
    `<rect width="100%" height="100%" fill="url(#y)" style="mix-blend-mode:screen"/>` +
    `<rect x="${edge}" y="${edge}" width="${width - edge * 2}" height="${height - edge * 2}" rx="10" fill="#800080" filter="url(#b)"/></svg>`);
}

export function GlassHeader({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    const element = ref.current;
    // Only Chromium applies SVG filters to a backdrop. Other browsers keep the plain blur.
    const brands = (navigator as { userAgentData?: { brands: { brand: string }[] } }).userAgentData?.brands;
    if (!element || !brands?.some(b => b.brand === "Chromium")) return;
    const observer = new ResizeObserver(() =>
      setSize({ width: element.offsetWidth, height: element.offsetHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <header ref={ref} className="glass-header" data-lens={size ? "true" : undefined}>
      {size && (
        <svg aria-hidden="true" width="0" height="0" className="absolute">
          <filter id="glass-lens" colorInterpolationFilters="sRGB" x="0" y="0" width="100%" height="100%">
            <feImage href={lens(size.width, size.height)} x="0" y="0" width={size.width} height={size.height} result="map" />
            <feGaussianBlur in="SourceGraphic" stdDeviation="5" result="soft" />
            <feDisplacementMap in="soft" in2="map" scale="64" xChannelSelector="R" yChannelSelector="B" />
          </filter>
        </svg>
      )}
      {children}
    </header>
  );
}
