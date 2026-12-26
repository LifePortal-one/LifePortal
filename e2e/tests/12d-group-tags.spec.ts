import { account, call, expect, signIn, snap, test } from '../support';

/** LP-548: `@` in a group chat offers its members; the tag is their name, and a link once sent. */
test('a group member is tagged by name', async ({ page }) => {
  const ana = await account('Ana');
  const beka = await account('Beka');
  const cira = await account('Cira');
  for (const [who, displayName] of [[ana, 'Ana Lomidze'], [beka, 'Beka Gelashvili'], [cira, 'Cira Dolidze']] as const)
    await call(who, 'PUT', '/social/me', { username: `t-${crypto.randomUUID().slice(0, 8)}`, displayName, bio: '', discoverable: true });
  for (const who of [beka, cira]) {
    await call(ana, 'PUT', `/social/connections/${who.id}`, { action: 'request' });
    await call(who, 'PUT', `/social/connections/${ana.id}`, { action: 'accept' });
  }
  const { id } = await call<{ id: string }>(ana, 'POST', '/messages/groups', { title: 'Gym crew', emoji: '💪', memberIds: [beka.id, cira.id] });

  await signIn(page, ana);
  await page.goto(`/messages/${id}`);
  const box = page.getByRole('textbox', { name: 'Message' });
  await box.click();
  await box.pressSequentially('Ready @');
  const offer = page.getByRole('listbox', { name: 'People to tag' });
  // Everyone in it but you.
  await expect(offer.getByRole('option')).toHaveCount(2);
  await snap(page, '12d-group-offer');
  await box.pressSequentially('gel');
  await offer.getByRole('button', { name: /Beka/ }).click();
  await expect(box).toHaveValue('Ready @Beka Gelashvili ');
  await box.press('Backspace');
  await box.press('Backspace');
  await expect(box).toHaveValue('Ready @Beka');
  await box.pressSequentially(' and @ci');
  await box.press('Enter');
  await expect(box).toHaveValue('Ready @Beka and @Cira Dolidze ');
  await expect(page.locator('mark')).toHaveText(['@Beka', '@Cira Dolidze']);
  await snap(page, '12d-group-names');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(box).toHaveValue('');
  const tag = page.getByRole('link', { name: '@Beka', exact: true });
  await expect(tag).toHaveAttribute('href', `/people/${beka.id}`);
  await expect(page.getByRole('link', { name: '@Cira Dolidze' })).toBeVisible();
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '12d-group-sent-dark');
});
