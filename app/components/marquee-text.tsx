import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "#app/utils/misc";

interface MarqueeTextProps {
  children: ReactNode;
  className?: string;
}

/**
 * Renders text that scrolls horizontally when it overflows its container.
 * Measures overflow on mount, on resize and when the text changes; static when text fits.
 */
export function MarqueeText({ children, className }: MarqueeTextProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const [overflows, setOverflows] = useState(false);
  const [distance, setDistance] = useState(0);

  useEffect(() => {
    const container = containerRef.current;
    const text = textRef.current;
    if (!container || !text) return;

    const measure = () => {
      const overflow = text.scrollWidth - container.clientWidth;
      setOverflows(overflow > 0);
      setDistance(overflow > 0 ? overflow : 0);
    };

    measure();

    const resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(container);
    resizeObserver.observe(text);
    // New text is measured again, even when it is as wide as the text before.
    const textObserver = new MutationObserver(measure);
    textObserver.observe(text, { childList: true, characterData: true, subtree: true });

    return () => {
      resizeObserver.disconnect();
      textObserver.disconnect();
    };
  }, []);

  return (
    <div ref={containerRef} className={cn("overflow-hidden whitespace-nowrap relative", className)}>
      {overflows ? (
        <span
          ref={textRef}
          className="inline-block animate-marquee"
          style={{ "--marquee-distance": `-${distance}px` } as React.CSSProperties}
        >
          {children}
        </span>
      ) : (
        <span ref={textRef} className="inline-block truncate">
          {children}
        </span>
      )}
    </div>
  );
}
