import { checkedUrl, fetchPage, isPrivateAddress, LinkRefused } from './link-fetch';

describe('link reader (LP-457)', () => {
  it('refuses IPv4-mapped IPv6 addresses in every spelling', () => {
    for (const address of [
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '::FFFF:7F00:0001',
      '0:0:0:0:0:ffff:7f00:1',
      '::ffff:a9fe:a9fe', // 169.254.169.254, the metadata address
      '::ffff:169.254.169.254',
      '::ffff:a00:1', // 10.0.0.1
      '::7f00:1', // IPv4-compatible
      '::',
      '::1',
      '2002:7f00:1::', // 6to4 around 127.0.0.1
      'fe80::1%eth0',
      'fd12::1',
      'ff02::1',
      '64:ff9b::7f00:1',
    ])
      expect([address, isPrivateAddress(address)]).toEqual([address, true]);
  });

  it('lets public addresses through', () => {
    for (const address of ['8.8.8.8', '::ffff:808:808', '::ffff:8.8.8.8', '2606:4700:4700::1111', '2002:808:808::'])
      expect([address, isPrivateAddress(address)]).toEqual([address, false]);
  });

  it('refuses the URL spellings that reach the server itself, before connecting', async () => {
    for (const raw of ['http://[::ffff:127.0.0.1]/', 'http://[::ffff:a9fe:a9fe]/latest/meta-data/', 'http://[::1]/', 'http://127.1/', 'http://0x7f000001/']) {
      expect(() => checkedUrl(raw)).toThrow(LinkRefused);
      await expect(fetchPage(raw)).rejects.toThrow('That address is not on the public internet.');
    }
  });
});
