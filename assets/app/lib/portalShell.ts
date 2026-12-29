import { useEffect, useState } from "react";

/**
 * What makes the Driver Portal behave like an app on a phone: its own title,
 * home-screen icon and full-bleed viewport. Set from here rather than in
 * base.html.twig because the office app shares that template.
 */
export function usePortalDocument() {
  useEffect(() => {
    const title = document.title;
    document.title = "Driver Portal";

    const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    const before = viewport?.content ?? "";
    if (viewport) viewport.content = "width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content";

    const tags = ([
      ["link", { rel: "manifest", href: "/driver-manifest.json" }],
      ["link", { rel: "apple-touch-icon", href: "/driver-icon-180.png" }],
      ["meta", { name: "apple-mobile-web-app-title", content: "Driver" }],
      ["meta", { name: "theme-color", content: getComputedStyle(document.body).backgroundColor }],
    ] as const).map(([tag, attrs]) => {
      const el = document.createElement(tag);
      Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
      document.head.appendChild(el);
      return el;
    });

    return () => {
      document.title = title;
      if (viewport) viewport.content = before;
      tags.forEach(el => el.remove());
    };
  }, []);
}

/**
 * The height left above the on-screen keyboard, or null while it is closed.
 * iOS draws the keyboard over the page without resizing it, which would leave
 * the chat box underneath.
 */
export function useKeyboardHeight(): number | null {
  const [height, setHeight] = useState<number | null>(null);

  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      const open = vv.scale === 1 && window.innerHeight - vv.height > 120;
      setHeight(open ? vv.height : null);
      if (open) window.scrollTo(0, 0);
    };
    vv.addEventListener("resize", update);
    return () => vv.removeEventListener("resize", update);
  }, []);

  // Once the page has shrunk, bring the field being typed in back into view.
  useEffect(() => {
    if (height !== null) document.activeElement?.scrollIntoView({ block: "nearest" });
  }, [height]);

  return height;
}
