import { keepWanted, pageMissing, takeWanted } from './missing-page';

const answers = (body: string, ok = true) => (async () => ({ ok, text: async () => body })) as unknown as typeof fetch;

describe('pageMissing (LP-594)', () => {
  it('knows a page by its data file, and a missing one by getting Home instead', async () => {
    expect(await pageMissing('/money', answers('<!DOCTYPE html><html>'))).toBe(true);
    expect(await pageMissing('/money', answers('1:"$Sreact.fragment"'))).toBe(false);
  });
  it('never covers a page for any other reason', async () => {
    expect(await pageMissing('/', answers('<!DOCTYPE html>'))).toBe(false);
    expect(await pageMissing('/money', answers('<!DOCTYPE html>', false))).toBe(false);
    expect(await pageMissing('/money', (async () => { throw new Error('gone'); }) as unknown as typeof fetch)).toBe(false);
  });
});

describe('the page opened after the update', () => {
  const store = () => {
    const kept = new Map<string, string>();
    return { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) };
  };
  it('is given back once, and not much later', () => {
    const one = store();
    keepWanted('/money?a=1', one, 1000);
    expect(takeWanted(one, 2000)).toBe('/money?a=1');
    expect(takeWanted(one, 2000)).toBeNull();
    keepWanted('/money', one, 1000);
    expect(takeWanted(one, 1000 + 10 * 60_000)).toBeNull();
  });
  it('is only ever a path of this app', () => {
    for (const address of ['https://evil.example', '//evil.example', '/\\evil.example']) {
      const one = store();
      keepWanted(address, one, 1000);
      expect(takeWanted(one, 1000)).toBeNull();
    }
  });
});
