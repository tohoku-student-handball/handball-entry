// 画像（JPEG）を1ページずつ貼った PDF を作る（A4縦）。外部の部品は使わない。
const enc = new TextEncoder();

export interface PdfImage {
  /** JPEG のバイト列 */
  jpeg: Uint8Array;
  /** 画像のピクセル数 */
  width: number;
  height: number;
}

/** A4縦（595.28 × 841.89 pt）のページに、画像を1枚ずつ全面に貼った PDF */
export function imagesToPdf(images: PdfImage[], title = ""): Uint8Array {
  const W = 595.28;
  const H = 841.89;
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (b: Uint8Array | string) => {
    const bytes = typeof b === "string" ? enc.encode(b) : b;
    chunks.push(bytes);
    length += bytes.length;
  };
  const obj = (n: number, body: () => void) => {
    offsets[n] = length;
    push(`${n} 0 obj\n`);
    body();
    push("\nendobj\n");
  };
  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  const n = images.length;
  // 1: カタログ 2: ページ一覧 3: 情報 / ページごとに ページ・中身・画像 の3つ
  const pageId = (i: number) => 4 + i * 3;
  obj(1, () => push("<< /Type /Catalog /Pages 2 0 R >>"));
  obj(2, () => push(`<< /Type /Pages /Count ${n} /Kids [${images.map((_, i) => `${pageId(i)} 0 R`).join(" ")}] >>`));
  // 表題は UTF-16BE の16進で書く（日本語のため）
  const hex = [...title].map((ch) => ch.charCodeAt(0).toString(16).padStart(4, "0")).join("");
  obj(3, () => push(`<< /Title <FEFF${hex}> /Producer (handball-entry) >>`));
  images.forEach((img, i) => {
    const p = pageId(i);
    const content = `q ${W} 0 0 ${H} 0 0 cm /Im${i} Do Q`;
    obj(p, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im${i} ${p + 2} 0 R >> >> /Contents ${p + 1} 0 R >>`));
    obj(p + 1, () => push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
    obj(p + 2, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${img.width} /Height ${img.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${img.jpeg.length} >>\nstream\n`);
      push(img.jpeg);
      push("\nendstream");
    });
  });
  const total = 4 + n * 3;
  const xref = length;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let i = 1; i < total; i++) push(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${total} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(length);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}
