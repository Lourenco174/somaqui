const SITE_HOST = "somaqui.online";
const INDEXNOW_KEY = "8f4c2a91e7b04d6f9a3c1e5b7d2084a6";
const KEY_LOCATION = `https://${SITE_HOST}/somaqui-indexnow-key.txt`;

const URL_LIST = [
  `https://${SITE_HOST}/`,
  `https://${SITE_HOST}/pgca-angola`,
  `https://${SITE_HOST}/saft-ao`,
  `https://${SITE_HOST}/fiscalidade-angola`,
];

async function pingIndexNow() {
  const payload = {
    host: SITE_HOST,
    key: INDEXNOW_KEY,
    keyLocation: KEY_LOCATION,
    urlList: URL_LIST,
  };

  console.log(`Enviando ${URL_LIST.length} URL(s) para IndexNow (${SITE_HOST})...`);
  try {
    const res = await fetch("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(payload),
    });
    const text = await res.text().catch(() => "");
    if (!res.ok) {
      console.error(`IndexNow respondeu HTTP ${res.status}: ${text || res.statusText}`);
      process.exitCode = 1;
      return;
    }
    console.log(`IndexNow aceite com sucesso (HTTP ${res.status}).`);
  } catch (err) {
    console.error(
      "Não foi possível contactar api.indexnow.org a partir deste ambiente:",
      err instanceof Error ? err.message : String(err)
    );
    process.exitCode = 1;
  }
}

pingIndexNow();
