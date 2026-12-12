// Chuyển dữ liệu CỤC BỘ (bản chay-local.bat) lên web app trên Cloudflare.
//  - D1: GHI ĐÈ toàn bộ dữ liệu trên web bằng dữ liệu trên máy này.
//  - Ảnh / tài liệu (R2): chép từng file lên kho giapha-media trên mạng.
// Dùng: node scripts/dua-len-web.mjs        (hoặc nhấp đúp dua-len-mang.bat)
// Đăng nhập Cloudflare: lần đầu wrangler mở trình duyệt để đăng nhập,
// hoặc điền CF_API_TOKEN / CF_ACCOUNT_ID vào .env.
// --thu-local <thư mục>: chạy thử, "web" là một D1/R2 cục bộ khác (không đụng Cloudflare).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";

const GOC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DB = "giapha-db", BUCKET = "giapha-media";
const LOCAL = ["--local", "--config", "wrangler.local.toml"];
const TAM_TOML = "_dong-bo.toml", TAM_DATA = "_dong-bo-data.sql", TAM_SQL = "_dong-bo.sql", TAM_FILE = "_dong-bo.file";

const argv = process.argv.slice(2);
const iThu = argv.indexOf("--thu-local");
const THU = iThu >= 0 ? argv[iThu + 1] : null;
const CO = argv.includes("--yes");

const die = (m) => { console.error(`\n[LOI] ${m}`); donDep(); process.exit(1); };
function donDep() {
  for (const f of [TAM_TOML, TAM_DATA, TAM_SQL, TAM_FILE]) fs.rmSync(path.join(GOC, f), { force: true });
}

function wr(args, { lay = false } = {}) {
  const r = spawnSync("npx", ["wrangler", ...args], {
    cwd: GOC, encoding: "utf8", shell: process.platform === "win32",
    stdio: lay ? ["inherit", "pipe", "pipe"] : "inherit",
  });
  return { ok: r.status === 0, stdout: r.stdout || "", out: (r.stdout || "") + (r.stderr || "") };
}
// Lấy đoạn JSON trong output của wrangler (bỏ cảnh báo phía trước)
function json(out) {
  const i = out.indexOf("[");
  if (i < 0) throw new Error(out);
  return JSON.parse(out.slice(i, out.lastIndexOf("]") + 1));
}
const hoi = (sql, dich = LOCAL) => {
  const r = wr(["d1", "execute", DB, ...dich, "--json", "--command", process.platform === "win32" ? `"${sql}"` : sql], { lay: true });
  if (!r.ok) die(`Truy vấn thất bại:\n${r.out}`);
  return json(r.stdout)[0].results;
};

// .env (nếu có) → biến wrangler hiểu
const envFile = path.join(GOC, ".env");
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*(CF_API_TOKEN|CF_ACCOUNT_ID)\s*=\s*(.+?)\s*$/);
    if (m && !m[2].startsWith("your_"))
      process.env[m[1] === "CF_API_TOKEN" ? "CLOUDFLARE_API_TOKEN" : "CLOUDFLARE_ACCOUNT_ID"] = m[2];
  }
}

console.log("\n== Chuyển dữ liệu máy này lên web app ==\n");

// 1. Đích: D1/R2 trên Cloudflare (hoặc thư mục thử)
let DICH;
if (THU) {
  DICH = ["--local", "--config", "wrangler.local.toml", "--persist-to", THU];
  console.log(`[thử] Đích là thư mục cục bộ: ${THU}`);
} else {
  const who = wr(["whoami"], { lay: true });
  if (/not authenticated|not logged in/i.test(who.out)) {
    console.log("Chưa đăng nhập Cloudflare — mở trình duyệt để đăng nhập...");
    if (!wr(["login"]).ok) die("Đăng nhập Cloudflare thất bại.");
  }
  const ds = wr(["d1", "list", "--json"], { lay: true });
  if (!ds.ok) die(`Không đọc được danh sách D1:\n${ds.out}`);
  const db = json(ds.stdout).find((d) => d.name === DB);
  if (!db) die(`Không thấy D1 "${DB}" trên Cloudflare. Deploy web app trước đã.`);
  fs.writeFileSync(path.join(GOC, TAM_TOML), [
    `name = "giapha"`, `main = "workers/api/index.js"`, `compatibility_date = "2025-01-01"`,
    `[[d1_databases]]`, `binding = "DB"`, `database_name = "${DB}"`, `database_id = "${db.uuid || db.id}"`,
    `[[r2_buckets]]`, `binding = "MEDIA"`, `bucket_name = "${BUCKET}"`, ""].join("\n"));
  DICH = ["--remote", "--config", TAM_TOML];
  console.log(`D1 trên web: ${DB} (${db.uuid || db.id})`);
}

// 2. Đọc dữ liệu máy này
const bang = hoi(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%' ORDER BY rowid`).map((r) => r.name);
if (!bang.includes("nguoi")) die("Máy này chưa có dữ liệu (chưa chạy chay-local.bat?).");
const soNguoi = hoi("SELECT COUNT(*) AS n FROM nguoi")[0].n;
const media = hoi("SELECT r2_key FROM media").map((r) => r.r2_key);
console.log(`Máy này: ${soNguoi} người, ${media.length} ảnh/tài liệu.`);

// 3. Xác nhận
if (!CO) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const x = await rl.question("\nDữ liệu trên WEB sẽ bị GHI ĐÈ. Gõ YES rồi Enter để tiếp tục: ");
  rl.close();
  if (x.trim().toUpperCase() !== "YES") { console.log("Đã huỷ."); donDep(); process.exit(0); }
}

// 4. Xuất dữ liệu (không kèm schema), ghép: schema (IF NOT EXISTS) + xoá sạch + dữ liệu
console.log("\nXuất dữ liệu máy này...");
if (!wr(["d1", "export", DB, ...LOCAL, "--no-schema", "--output", TAM_DATA], { lay: true }).ok)
  die("Xuất dữ liệu cục bộ thất bại.");
const data = fs.readFileSync(path.join(GOC, TAM_DATA), "utf8");
const schema = fs.readFileSync(path.join(GOC, "schema.sql"), "utf8");
const xoa = [...bang].reverse().map((b) => `DELETE FROM "${b}";`).join("\n");
fs.writeFileSync(path.join(GOC, TAM_SQL),
  `PRAGMA defer_foreign_keys = true;\n${schema}\n${xoa}\n${data.replace(/^PRAGMA defer_foreign_keys\s*=\s*\w+;\s*$/gim, "")}\n`);

console.log("Ghi lên D1 trên web...");
const nap = wr(["d1", "execute", DB, ...DICH, "--yes", "--file", TAM_SQL], { lay: true });
if (!nap.ok) die(`Ghi D1 thất bại:\n${nap.out}`);
console.log("✓ Đã chuyển dữ liệu D1");

// 5. Ảnh / tài liệu
const MIME = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp",
  heic: "image/heic", pdf: "application/pdf", doc: "application/msword", txt: "text/plain",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
let ok = 0;
const loi = [];
for (const [i, key] of media.entries()) {
  process.stdout.write(`\rẢnh/tài liệu ${i + 1}/${media.length}...`);
  const g = wr(["r2", "object", "get", `${BUCKET}/${key}`, ...LOCAL, "--file", TAM_FILE], { lay: true });
  if (!g.ok) { loi.push(key); continue; }
  const ct = MIME[key.split(".").pop().toLowerCase()] || "application/octet-stream";
  const p = wr(["r2", "object", "put", `${BUCKET}/${key}`, ...DICH, "--file", TAM_FILE, "--content-type", ct], { lay: true });
  p.ok ? ok++ : loi.push(key);
}
if (media.length) console.log(`\n✓ Đã chép ${ok}/${media.length} ảnh/tài liệu`);
if (loi.length) console.log(`! Không chép được ${loi.length} file:\n  ${loi.join("\n  ")}`);

donDep();
console.log("\nXong. Mở web app và tải lại trang để xem.");
