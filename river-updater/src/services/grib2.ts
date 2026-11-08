/**
 * Decodificador mínimo de GRIB2 (grade regular lat/lon, sem bitmap) para as fontes ALTERNATIVAS de chuva:
 *  - ECMWF IFS Open Data: empacotamento CCSDS/AEC (template 5.42);
 *  - MERGE/CPTEC-INPE (e GFS): empacotamento complexo com diferenças espaciais (template 5.3);
 *  - empacotamento simples (template 5.0).
 * Sem dependências externas. Validado contra o ecCodes nos testes (river-updater/src/tests/grib2.test.ts).
 * Tudo que não for reconhecido LANÇA erro: nunca devolve valores "chutados".
 */

export interface Grib2Field {
  discipline: number;
  category: number;
  number: number;
  /** Data/hora de referência (UTC) da rodada, em ms */
  refTimeMs: number;
  /** Fim do intervalo estatístico (template 4.8), em ms; NaN se o produto não for de intervalo */
  endTimeMs: number;
  ni: number;
  nj: number;
  /** graus; longitudes no padrão do arquivo (0..360 ou -180..180) */
  lat1: number;
  lon1: number;
  di: number;
  dj: number;
  /** true quando a primeira linha é a mais ao sul */
  jPositive: boolean;
  /** valores na ordem do arquivo: linha (j) × coluna (i); NaN = ausente */
  values: Float32Array;
}

const yieldLoop = () => new Promise<void>((r) => setImmediate(r));

/** Inteiro com bit de sinal (padrão do GRIB2) */
function signMag(v: number, bytes: number): number {
  const top = 2 ** (bytes * 8 - 1);
  return v >= top ? -(v - top) : v;
}

class BitReader {
  private pos = 0; // em bits
  constructor(private buf: Buffer, startByte = 0, private endByte = buf.length) { this.pos = startByte * 8; }
  get bitPos(): number { return this.pos; }
  alignByte(): void { this.pos = Math.ceil(this.pos / 8) * 8; }
  get bytePos(): number { return this.pos >> 3; }
  bit(): number {
    const byte = this.pos >> 3;
    if (byte >= this.endByte) throw new Error('fim dos dados');
    const b = (this.buf[byte] >> (7 - (this.pos & 7))) & 1;
    this.pos++;
    return b;
  }
  /** até 32 bits, sem sinal */
  bits(n: number): number {
    if (n === 0) return 0;
    let v = 0;
    let left = n;
    while (left > 0) {
      const byte = this.pos >> 3;
      if (byte >= this.endByte) throw new Error('fim dos dados');
      const avail = 8 - (this.pos & 7);
      const take = Math.min(avail, left);
      const part = (this.buf[byte] >> (avail - take)) & ((1 << take) - 1);
      v = v * (1 << take) + part;
      this.pos += take;
      left -= take;
    }
    return v;
  }
  /** quantidade de zeros antes do primeiro 1 */
  fs(): number {
    let n = 0;
    while (this.bit() === 0) n++;
    return n;
  }
}

/** CCSDS 121.0-B-3 (libaec), amostras sem sinal, com pré-processamento (unit delay). */
async function aecDecode(data: Buffer, nvals: number, nbits: number, flags: number, blockSize: number, rsi: number): Promise<Float64Array> {
  const SIGNED = 1, RESTRICTED = 16, PREPROCESS = 8;
  if (flags & SIGNED) throw new Error('AEC com sinal não suportado');
  if (flags & RESTRICTED) throw new Error('AEC restrito não suportado');
  if (nbits < 1 || nbits > 24) throw new Error(`AEC: ${nbits} bits por amostra não suportado`);
  const pre = (flags & PREPROCESS) !== 0;
  const idLen = nbits > 16 ? 5 : nbits > 8 ? 4 : 3;
  const allOnes = (1 << idLen) - 1;
  const xmax = 2 ** nbits - 1;
  const br = new BitReader(data);
  const out = new Float64Array(nvals);
  let o = 0;
  const J = blockSize;

  while (o < nvals) {
    await yieldLoop();
    // um segmento RSI = até `rsi` blocos; o primeiro traz a amostra de referência
    const segStart = o;
    let blockInSeg = 0;
    while (blockInSeg < rsi && o < nvals) {
      const first = blockInSeg === 0;
      const hasRef = pre && first;
      const id = br.bits(idLen);
      // buffer do bloco (valores ainda "mapeados", exceto a referência)
      const blk = new Float64Array(J);
      let n = 0; // amostras preenchidas em blk
      let zeroBlocks = 0;
      if (id === 0) {
        const sub = br.bits(1);
        if (hasRef) { blk[n++] = br.bits(nbits); }
        if (sub === 0) {
          // bloco(s) de zeros
          let zb = br.fs() + 1;
          if (zb === 5) zb = Math.min(rsi - blockInSeg, 64 - (blockInSeg % 64)); // ROS: até o fim do grupo de 64 blocos ou do RSI
          else if (zb > 5) zb -= 1;
          zeroBlocks = zb;
          // o primeiro bloco do grupo é este (já tem a ref, se houver); os demais são só zeros
        } else {
          // segunda extensão: pares codificados por um único FS
          const pairs = J / 2;
          let pi = hasRef ? 1 : 0; // com referência, o primeiro elemento do primeiro par é a própria referência
          for (let p = hasRef ? 0 : 0; p < pairs; p++) {
            const m = br.fs();
            const t = Math.floor((Math.sqrt(8 * m + 1) - 1) / 2);
            const d2 = m - (t * (t + 1)) / 2;
            const d1 = t - d2;
            if (p === 0 && hasRef) { blk[n++] = d2; continue; }
            if (n < J) blk[n++] = d1;
            if (n < J) blk[n++] = d2;
          }
          void pi;
        }
      } else if (id === allOnes) {
        // não comprimido: J amostras de nbits
        for (; n < J; n++) blk[n] = br.bits(nbits);
      } else {
        const k = id - 1;
        if (hasRef) blk[n++] = br.bits(nbits);
        const fsVals = new Array<number>(J - n);
        for (let i = 0; i < fsVals.length; i++) fsVals[i] = br.fs();
        for (let i = 0; i < fsVals.length; i++) {
          const low = k > 0 ? br.bits(k) : 0;
          blk[n++] = fsVals[i] * 2 ** k + low;
        }
      }
      // zeros: blocos seguintes
      const blocksHere = id === 0 && zeroBlocks > 0 ? zeroBlocks : 1;
      const total = blocksHere * J;
      const samples = new Float64Array(total);
      samples.set(blk.subarray(0, Math.min(n, total)));
      // (blocos de zero já têm zeros nas posições restantes)
      for (let i = 0; i < total && o < nvals; i++) out[o++] = samples[i];
      blockInSeg += blocksHere;
    }
    // desfaz o pré-processamento neste segmento
    if (pre) {
      let prev = out[segStart];
      for (let i = segStart + 1; i < o; i++) {
        const d = out[i];
        const theta = Math.min(prev, xmax - prev);
        let delta: number;
        if (d <= 2 * theta) delta = d % 2 === 0 ? d / 2 : -(d + 1) / 2;
        else delta = theta === prev ? d - theta : theta - d;
        prev += delta;
        out[i] = prev;
      }
    }
  }
  return out;
}

interface Sec5 {
  template: number;
  nvals: number;
  ref: number;
  e: number;
  d: number;
  nbits: number;
  raw: Buffer;
}

function readFloat32(buf: Buffer, off: number): number { return buf.readFloatBE(off); }

/** Valores "X" empacotados -> reais: (R + X·2^E) / 10^D */
function scale(x: ArrayLike<number>, s: Sec5): Float32Array {
  const out = new Float32Array(x.length);
  const mul = 2 ** s.e, dd = 10 ** s.d;
  for (let i = 0; i < x.length; i++) out[i] = (s.ref + x[i] * mul) / dd;
  return out;
}

function decodeSimple(s: Sec5, data: Buffer): Float32Array {
  const x = new Float64Array(s.nvals);
  if (s.nbits === 0) return scale(x, s);
  const br = new BitReader(data);
  for (let i = 0; i < s.nvals; i++) x[i] = br.bits(s.nbits);
  return scale(x, s);
}

function decodeComplexSpatial(s: Sec5, data: Buffer): Float32Array {
  const r = s.raw; // seção 5 inteira
  const missingMgmt = r[22]; // 0 = sem valores ausentes; 1/2 = há sentinelas: só aceitamos se nenhuma aparecer nos dados (checado abaixo)
  if (missingMgmt > 2) throw new Error('GRIB2 5.3: gestão de valores ausentes desconhecida');
  const ng = r.readUInt32BE(31);
  const refGw = r[35], bitsGw = r[36];
  const refGl = r.readUInt32BE(37), lenInc = r[41], lastLen = r.readUInt32BE(42), bitsGl = r[46];
  const order = r[47], extra = r[48];
  if (order !== 1 && order !== 2) throw new Error(`GRIB2 5.3: ordem ${order} não suportada`);
  let p = 0;
  const first: number[] = [];
  for (let k = 0; k < order; k++) { first.push(data.readUIntBE(p, extra)); p += extra; }
  const minimum = signMag(data.readUIntBE(p, extra), extra); p += extra;
  const br = new BitReader(data, p);
  const refs: number[] = new Array(ng), widths: number[] = new Array(ng), lens: number[] = new Array(ng);
  for (let g = 0; g < ng; g++) refs[g] = br.bits(s.nbits);
  br.alignByte();
  for (let g = 0; g < ng; g++) widths[g] = br.bits(bitsGw) + refGw;
  br.alignByte();
  for (let g = 0; g < ng; g++) lens[g] = br.bits(bitsGl) * lenInc + refGl;
  lens[ng - 1] = lastLen;
  br.alignByte();
  const x = new Float64Array(s.nvals);
  let i = 0;
  for (let g = 0; g < ng; g++) {
    if (missingMgmt > 0 && ((widths[g] === 0 && refs[g] === 2 ** s.nbits - 1) || (widths[g] > 0 && refs[g] + 2 ** widths[g] - 1 >= 0 && false))) {
      throw new Error('GRIB2 5.3: valores ausentes no campo (não suportado)');
    }
    for (let k = 0; k < lens[g]; k++) {
      if (i >= s.nvals) throw new Error('GRIB2 5.3: mais valores que o declarado');
      const raw = widths[g] === 0 ? 0 : br.bits(widths[g]);
      if (missingMgmt > 0 && widths[g] > 0 && raw === 2 ** widths[g] - 1) throw new Error('GRIB2 5.3: valores ausentes no campo (não suportado)');
      x[i++] = raw + refs[g];
    }
  }
  if (i !== s.nvals) throw new Error('GRIB2 5.3: menos valores que o declarado');
  // desfaz as diferenças espaciais
  const y = new Float64Array(s.nvals);
  if (order === 1) {
    y[0] = first[0];
    for (let n = 1; n < s.nvals; n++) y[n] = x[n] + minimum + y[n - 1];
  } else {
    y[0] = first[0]; y[1] = first[1];
    for (let n = 2; n < s.nvals; n++) y[n] = x[n] + minimum + 2 * y[n - 1] - y[n - 2];
  }
  return scale(y, s);
}

/** Decodifica TODAS as mensagens do buffer. Só aceita grade regular lat/lon (template 3.0), sem bitmap. */
export interface Grib2Select { discipline: number; category: number; number: number }
/** `select`: só as mensagens que passam no filtro são decodificadas (as demais são puladas sem erro, mesmo que usem empacotamento não suportado). */
export async function decodeGrib2(buf: Buffer, opts: { select?: (m: Grib2Select) => boolean } = {}): Promise<Grib2Field[]> {
  const fields: Grib2Field[] = [];
  let pos = 0;
  while (pos < buf.length) {
    if (buf.subarray(pos, pos + 4).toString('latin1') !== 'GRIB') throw new Error('não é GRIB2 (cabeçalho ausente)');
    if (buf[pos + 7] !== 2) throw new Error(`GRIB edição ${buf[pos + 7]} não suportada`);
    const discipline = buf[pos + 6];
    const total = Number(buf.readBigUInt64BE(pos + 8));
    const msg = buf.subarray(pos, pos + total);
    if (msg.subarray(total - 4).toString('latin1') !== '7777') throw new Error('mensagem GRIB2 truncada');
    let p = 16;
    let refTimeMs = NaN;
    let grid: Partial<Grib2Field> = {};
    let cat = -1, num = -1;
    let endTimeMs = NaN;
    let sec5: Sec5 | null = null;
    let bitmapOk = false;
    let values: Float32Array | null = null;
    let skip = false;
    while (p < total - 4) {
      const len = msg.readUInt32BE(p), sn = msg[p + 4];
      const sec = msg.subarray(p, p + len);
      if (sn === 1) {
        refTimeMs = Date.UTC(sec.readUInt16BE(12), sec[14] - 1, sec[15], sec[16], sec[17], sec[18]);
      } else if (sn === 3) {
        if (sec.readUInt16BE(12) !== 0) throw new Error(`grade template ${sec.readUInt16BE(12)} não suportada (só lat/lon regular)`);
        const ni = sec.readUInt32BE(30), nj = sec.readUInt32BE(34);
        const lat1 = signMag(sec.readUInt32BE(46), 4) / 1e6, lon1 = sec.readUInt32BE(50) / 1e6;
        const di = sec.readUInt32BE(63) / 1e6, dj = sec.readUInt32BE(67) / 1e6;
        const scan = sec[71];
        if ((scan & 0b10100000) !== 0) throw new Error('varredura não suportada (sentido de i ou j consecutivo)');
        grid = { ni, nj, lat1, lon1, di, dj, jPositive: (scan & 0x40) !== 0 };
      } else if (sn === 4) {
        cat = sec[9]; num = sec[10];
        if (sec.readUInt16BE(7) === 8 && sec.length >= 41) endTimeMs = Date.UTC(sec.readUInt16BE(34), sec[36] - 1, sec[37], sec[38], sec[39], sec[40]);
        skip = opts.select ? !opts.select({ discipline, category: cat, number: num }) : false;
      } else if (sn === 5) {
        const template = sec.readUInt16BE(9);
        sec5 = { template, nvals: sec.readUInt32BE(5), ref: readFloat32(sec, 11), e: signMag(sec.readUInt16BE(15), 2), d: signMag(sec.readUInt16BE(17), 2), nbits: sec[19], raw: sec };
      } else if (sn === 6 && !skip) {
        if (sec[5] !== 255) throw new Error('GRIB2 com bitmap não suportado');
        bitmapOk = true;
      } else if (sn === 7 && !skip) {
        if (!sec5 || !bitmapOk) throw new Error('GRIB2 fora de ordem (seção 7 sem 5/6)');
        const data = sec.subarray(5);
        if (sec5.template === 0) values = decodeSimple(sec5, data);
        else if (sec5.template === 3) values = decodeComplexSpatial(sec5, data);
        else if (sec5.template === 42) {
          const x = await aecDecode(data, sec5.nvals, sec5.nbits, sec.length >= 0 ? sec5.raw[21] : 0, sec5.raw[22], sec5.raw.readUInt16BE(23));
          values = scale(x, sec5);
        } else throw new Error(`empacotamento template 5.${sec5.template} não suportado`);
      }
      p += len;
    }
    if (skip) { pos += total; continue; }
    if (!values || grid.ni == null || grid.nj == null) throw new Error('mensagem GRIB2 sem dados ou sem grade');
    if (values.length !== grid.ni * grid.nj) throw new Error(`número de valores (${values.length}) diferente da grade (${grid.ni}x${grid.nj})`);
    fields.push({ discipline, category: cat, number: num, refTimeMs, endTimeMs, ...(grid as Required<typeof grid>), values } as Grib2Field);
    pos += total;
  }
  return fields;
}

/** Interpolação bilinear no ponto (lat, lon em graus, lon -180..180 ou 0..360). NaN fora da grade ou sobre valor ausente. */
export function sampleBilinear(f: Grib2Field, lat: number, lon: number): number {
  const lonSpan = f.di * (f.ni - 1);
  let dx = lon - f.lon1;
  dx = ((dx % 360) + 360) % 360;
  if (dx > lonSpan + 1e-9) return NaN;
  const fx = dx / f.di;
  const fy = f.jPositive ? (lat - f.lat1) / f.dj : (f.lat1 - lat) / f.dj;
  if (fy < -1e-9 || fy > f.nj - 1 + 1e-9) return NaN;
  const ix = Math.min(f.ni - 2, Math.max(0, Math.floor(fx))), iy = Math.min(f.nj - 2, Math.max(0, Math.floor(fy)));
  const tx = Math.min(1, Math.max(0, fx - ix)), ty = Math.min(1, Math.max(0, fy - iy));
  const v = (x: number, y: number) => f.values[y * f.ni + x];
  const a = v(ix, iy), b = v(ix + 1, iy), c = v(ix, iy + 1), d = v(ix + 1, iy + 1);
  return a * (1 - tx) * (1 - ty) + b * tx * (1 - ty) + c * (1 - tx) * ty + d * tx * ty;
}
