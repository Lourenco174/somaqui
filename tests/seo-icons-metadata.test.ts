import fs from "node:fs";
import path from "node:path";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import manifest from "@/app/manifest";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { SITE_URL, SOMAQUI_FAQ } from "@/lib/seo-data";

const PUBLIC_DIR = path.join(process.cwd(), "public");

describe("SEO, Favicon Oficial SOMAQUI, Sitemap, Robots e Manifest", () => {
  it("1. Todos os ícones PNG/ICO/SVG oficiais existem com assinaturas mágicas e dimensões exactas", () => {
    const pngSpecs: Array<[string, number, number]> = [
      ["icon-48.png", 48, 48],
      ["icon-96.png", 96, 96],
      ["apple-touch-icon.png", 180, 180],
      ["icon-192.png", 192, 192],
      ["icon-512.png", 512, 512],
      ["og-image.png", 1200, 630],
    ];

    for (const [file, expectedW, expectedH] of pngSpecs) {
      const buf = fs.readFileSync(path.join(PUBLIC_DIR, file));
      expect(buf.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      const decoded = PNG.sync.read(buf);
      expect(decoded.width).toBe(expectedW);
      expect(decoded.height).toBe(expectedH);
    }

    // favicon.ico deve ter cabeçalho ICO (00 00 01 00) e 3 resoluções (16, 32, 48)
    const ico = fs.readFileSync(path.join(PUBLIC_DIR, "favicon.ico"));
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    expect(ico.readUInt16LE(4)).toBe(3);

    // icon.svg sincronizado em public/ e src/app/ com múltiplo de 48px
    const pubSvg = fs.readFileSync(path.join(PUBLIC_DIR, "icon.svg"), "utf8");
    const appSvg = fs.readFileSync(path.join(process.cwd(), "src", "app", "icon.svg"), "utf8");
    expect(pubSvg).toContain('width="48"');
    expect(pubSvg).toContain('height="48"');
    expect(appSvg).toBe(pubSvg);

    // Chave IndexNow válida (hex 32 chars)
    const key = fs.readFileSync(path.join(PUBLIC_DIR, "somaqui-indexnow-key.txt"), "utf8").trim();
    expect(key).toMatch(/^[a-f0-9]{32}$/);
  });

  it("2. robots.txt, sitemap.xml e manifest.webmanifest apontam para somaqui.online e expõem ícones 48px+", () => {
    const r = robots();
    expect(r.sitemap).toBe(`${SITE_URL}/sitemap.xml`);
    expect(r.host).toBe(SITE_URL);
    const rules = Array.isArray(r.rules) ? r.rules[0] : r.rules;
    expect(rules.allow).toContain("/favicon.ico");
    expect(rules.allow).toContain("/icon-48.png");
    expect(rules.disallow).toContain("/api/");
    expect(rules.disallow).toContain("/admin/");
    expect(rules.disallow).toContain("/login");

    const sm = sitemap();
    const urls = sm.map((entry) => entry.url);
    expect(urls).toContain(`${SITE_URL}/`);
    expect(urls).toContain(`${SITE_URL}/pgca-angola`);
    expect(urls).toContain(`${SITE_URL}/saft-ao`);
    expect(urls).toContain(`${SITE_URL}/fiscalidade-angola`);
    for (const u of urls) {
      expect(u).not.toContain("vercel.app");
    }

    const mf = manifest();
    expect(mf.short_name).toBe("SOMAQUI");
    expect(mf.start_url).toBe("/");
    expect(mf.icons?.some((i) => i.sizes === "192x192")).toBe(true);
    expect(mf.icons?.some((i) => i.sizes === "512x512")).toBe(true);
    expect(SOMAQUI_FAQ.length).toBeGreaterThanOrEqual(6);
  });
});
