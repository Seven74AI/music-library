import { NavLink } from "react-router";
import { cn } from "#app/utils/misc.tsx";
import { desktopNavItemsFor } from "./app-navigation.ts";

export function DesktopNav({ signedIn }: { signedIn: boolean }) {
  const items = desktopNavItemsFor(signedIn);
  if (items.length === 0) return null;

  return (
    <nav
      aria-label="Primary navigation"
      className="-m-1 hidden min-w-0 items-center gap-1 overflow-x-auto p-1 [scrollbar-width:none] md:flex"
    >
      {items.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.to === "/"}
          prefetch="intent"
          aria-label={item.ariaLabel}
          className={({ isActive }) =>
            cn(
              "rounded-md px-2.5 py-1.5 text-sm font-medium whitespace-nowrap transition-colors",
              isActive
                ? "bg-brand-tint text-brand-ink"
                : "text-muted-foreground hover:bg-accent hover:text-foreground",
            )
          }
        >
          {item.label}
        </NavLink>
      ))}
    </nav>
  );
}
