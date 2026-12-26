import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { codeFrom, validRetailCode, ZXING_VERSION } from './barcode-reader';

describe('validRetailCode (spec 051)', () => {
  it('accepts EAN-13 and UPC-A with a correct check digit, and rejects a wrong one', () => {
    expect(validRetailCode('4006381333931')).toBe(true);
    expect(validRetailCode('4006381333932')).toBe(false);
    expect(validRetailCode('036000291452')).toBe(true);
    expect(validRetailCode('036000291453')).toBe(false);
  });

  it('leaves 8-digit codes to the reader (UPC-E checks its expanded form) and refuses anything else', () => {
    expect(validRetailCode('96385074')).toBe(true);
    expect(validRetailCode('12345')).toBe(false);
    expect(validRetailCode('https://example.com')).toBe(false);
  });
});

describe('codeFrom (LP-554)', () => {
  it('takes a product number printed as Code 128, in either reader’s spelling', () => {
    expect(codeFrom([{ format: 'Code128', text: '137817007707' }])).toBe('137817007707');
    expect(codeFrom([{ format: 'code_128', text: '4006381333931' }])).toBe('4006381333931');
  });

  it('leaves other Code 128 labels alone, 8 digits included', () => {
    for (const text of ['137817007708', '20261227', 'LOT-4411', '00340434161094042557']) expect(codeFrom([{ format: 'Code128', text }])).toBeNull();
  });

  it('prefers the shop code when a packet carries both', () => {
    expect(codeFrom([{ format: 'Code128', text: '137817007707' }, { format: 'EAN13', text: '4006381333931' }])).toBe('4006381333931');
    expect(codeFrom([{ format: 'upc_e', text: '01234565' }])).toBe('01234565');
  });
});

describe('the barcode reader’s WebAssembly (spec 051)', () => {
  it('is served from this site for exactly the installed zxing-wasm version', () => {
    const root = join(__dirname, '../../../..');
    const installed = JSON.parse(readFileSync(join(root, 'node_modules/zxing-wasm/package.json'), 'utf8')).version;
    expect(ZXING_VERSION).toBe(installed);
    // After upgrading: cp node_modules/zxing-wasm/dist/reader/zxing_reader.wasm apps/web/public/zxing/zxing_reader-<version>.wasm
    expect(existsSync(join(root, `apps/web/public/zxing/zxing_reader-${ZXING_VERSION}.wasm`))).toBe(true);
  });
});
