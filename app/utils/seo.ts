import { type ServerBuild } from "react-router";

export type SitemapEntry = {
  route: string;
  lastmod?: string;
  changefreq?: "always" | "hourly" | "daily" | "weekly" | "monthly" | "yearly" | "never";
  priority?: 0.0 | 0.1 | 0.2 | 0.3 | 0.4 | 0.5 | 0.6 | 0.7 | 0.8 | 0.9 | 1.0;
};

export type SEOHandle = {
  getSitemapEntries?: (
    request: Request,
  ) => Promise<Array<SitemapEntry | null> | null> | Array<SitemapEntry | null> | null;
};

export type SEOOptions = {
  siteUrl: string;
  headers?: HeadersInit;
};

export type RobotsPolicy = {
  type: "allow" | "disallow" | "sitemap" | "crawlDelay" | "userAgent";
  value: string;
};

export type RobotsConfig = {
  appendOnDefaultPolicies?: boolean;
  headers?: HeadersInit;
};

function typedBoolean<T>(value: T): value is Exclude<T, null | undefined | false> {
  return Boolean(value);
}

function removeTrailingSlash(s: string): string {
  return s.endsWith("/") ? s.slice(0, -1) : s;
}

function isEqualEntry(a: SitemapEntry, b: SitemapEntry): boolean {
  return (
    a.route === b.route &&
    a.lastmod === b.lastmod &&
    a.changefreq === b.changefreq &&
    a.priority === b.priority
  );
}

// Adapted from @nasa-gcn/remix-seo (Remix v2). That package peer-depends on
// `@remix-run/react` (v1/v2), which drags the vulnerable, un-patchable
// `react-router@6` line into the tree. Ported here against react-router v8's
// `ServerBuild` route manifest so the dependency can be dropped entirely.
async function getSitemapXml(
  request: Request,
  routes: ServerBuild["routes"],
  options: { siteUrl: string },
): Promise<string> {
  const { siteUrl } = options;

  function getEntry({ route, lastmod, changefreq, priority = 0.7 }: SitemapEntry): string {
    return `
  <url>
    <loc>${siteUrl}${route}</loc>
    ${lastmod ? `<lastmod>${lastmod}</lastmod>` : ""}
    ${changefreq ? `<changefreq>${changefreq}</changefreq>` : ""}
    ${typeof priority === "number" ? `<priority>${priority}</priority>` : ""}
  </url>
    `.trim();
  }

  const rawSitemapEntries = (
    await Promise.all(
      Object.entries(routes).map(async ([id, route]) => {
        if (id === "root" || !route) return;
        const mod = route.module;
        const handle = mod.handle as SEOHandle | undefined;
        if (handle?.getSitemapEntries) {
          return handle.getSitemapEntries(request);
        }
        // Exclude resource routes from the sitemap (these are opt-in via the
        // getSitemapEntries method).
        if (!("default" in mod)) return;

        const manifestEntry = route;
        let parentId = manifestEntry.parentId;
        let parent = parentId ? routes[parentId] : undefined;
        let path: string | undefined;
        if (manifestEntry.path) {
          path = removeTrailingSlash(manifestEntry.path);
        } else if (manifestEntry.index) {
          path = "";
        } else {
          return;
        }
        while (parent) {
          // the root path is '/', so it messes things up if we add another '/'
          const parentPath = parent.path ? removeTrailingSlash(parent.path) : "";
          path = `${parentPath}/${path}`;
          parentId = parent.parentId;
          parent = parentId ? routes[parentId] : undefined;
        }
        // dynamic routes can't be handled without a getSitemapEntries function
        if (path.includes(":")) return;
        return { route: removeTrailingSlash(path) };
      }),
    )
  )
    .flatMap((z) => z)
    .filter(typedBoolean);

  const sitemapEntries: SitemapEntry[] = [];
  for (const entry of rawSitemapEntries) {
    const existingEntryForRoute = sitemapEntries.find((e) => e.route === entry.route);
    if (existingEntryForRoute) {
      if (!isEqualEntry(existingEntryForRoute, entry)) {
        console.warn(`Duplicate route for ${entry.route} with different sitemap data`, {
          entry,
          existingEntryForRoute,
        });
      }
    } else {
      sitemapEntries.push(entry);
    }
  }

  return `
  <?xml version="1.0" encoding="UTF-8"?>
  <urlset
    xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
    xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
    xsi:schemaLocation="http://www.sitemaps.org/schemas/sitemap/0.9 http://www.sitemaps.org/schemas/sitemap/0.9/sitemap.xsd"
  >
    ${sitemapEntries.map((entry) => getEntry(entry)).join("")}
  </urlset>
    `.trim();
}

export async function generateSitemap(
  request: Request,
  routes: ServerBuild["routes"],
  options: SEOOptions,
): Promise<Response> {
  const { siteUrl, headers } = options;
  const sitemap = await getSitemapXml(request, routes, { siteUrl });
  const bytes = new TextEncoder().encode(sitemap).byteLength;
  return new Response(sitemap, {
    headers: {
      ...headers,
      "Content-Type": "application/xml",
      "Content-Length": String(bytes),
    },
  });
}

const defaultPolicies: RobotsPolicy[] = [
  { type: "userAgent", value: "*" },
  { type: "allow", value: "/" },
];

const typeTextMap: Record<RobotsPolicy["type"], string> = {
  userAgent: "User-agent",
  allow: "Allow",
  disallow: "Disallow",
  sitemap: "Sitemap",
  crawlDelay: "Crawl-delay",
};

function getRobotsText(policies: RobotsPolicy[]): string {
  return policies.reduce((acc, policy) => {
    const { type, value } = policy;
    return `${acc}${typeTextMap[type]}: ${value}\n`;
  }, "");
}

export async function generateRobotsTxt(
  policies: RobotsPolicy[] = [],
  { appendOnDefaultPolicies = true, headers }: RobotsConfig = {},
): Promise<Response> {
  const policiesToUse = appendOnDefaultPolicies ? [...defaultPolicies, ...policies] : policies;
  const robotText = await getRobotsText(policiesToUse);
  const bytes = new TextEncoder().encode(robotText).byteLength;
  return new Response(robotText, {
    headers: {
      ...headers,
      "Content-Type": "text/plain",
      "Content-Length": String(bytes),
    },
  });
}
