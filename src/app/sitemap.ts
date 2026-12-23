import type { MetadataRoute } from "next";

const SITE_URL = "https://somaqui.online";

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date("2026-12-23T00:00:00.000Z");

  return [
    {
      url: `${SITE_URL}/`,
      lastModified,
      changeFrequency: "weekly",
      priority: 1.0,
    },
    {
      url: `${SITE_URL}/pgca-angola`,
      lastModified,
      changeFrequency: "monthly",
      priority: 0.9,
    },
    {
      url: `${SITE_URL}/saft-ao`,
      lastModified,
      changeFrequency: "monthly",
      priority: 0.9,
    },
    {
      url: `${SITE_URL}/fiscalidade-angola`,
      lastModified,
      changeFrequency: "monthly",
      priority: 0.9,
    },
  ];
}
