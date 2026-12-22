import { pastedImages } from './pasted-files';

const paste = (types: string[], text: Record<string, string> = {}) =>
  pastedImages({
    files: types.map((type) => ({ type }) as File) as unknown as FileList,
    getData: (type: string) => text[type] ?? '',
  });

describe('pastedImages (LP-498)', () => {
  it('takes a copied picture, with the HTML a browser puts beside it or a file name', () => {
    expect(paste(['image/png'])).toHaveLength(1);
    expect(paste(['image/png'], { 'text/html': '<img src="x">' })).toHaveLength(1);
    expect(paste(['image/jpeg'], { 'text/plain': 'photo.jpg' })).toHaveLength(1);
  });

  it('leaves text alone, also when Word or Excel adds a picture of it, and other files', () => {
    expect(paste([], { 'text/plain': 'hello' })).toHaveLength(0);
    expect(paste(['image/png'], { 'text/plain': 'a\tb', 'text/html': '<table></table>' })).toHaveLength(0);
    expect(paste(['application/pdf'])).toHaveLength(0);
  });
});
