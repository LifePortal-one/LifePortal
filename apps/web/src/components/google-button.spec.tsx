import { act, fireEvent, render, screen } from '@testing-library/react';
import { AuthCancelled } from '../lib/native-auth';
import { startGoogle } from '../lib/google-signin';
import { GoogleButton } from './google-button';

jest.mock('../lib/google-signin', () => ({ startGoogle: jest.fn() }));
const start = startGoogle as jest.Mock;
const press = async () => act(async () => void fireEvent.click(screen.getByRole('button')));

// LP-510: every failure used to end with the button as it was and nothing said.
it('says when Google could not be opened, and nothing when the person closed it', async () => {
  render(<GoogleButton />);
  start.mockRejectedValueOnce(new Error('no sheet'));
  await press();
  expect(screen.getByRole('alert').textContent).toContain('did not work');
  start.mockRejectedValueOnce(new AuthCancelled());
  await press();
  expect(screen.queryByRole('alert')).toBeNull();
  expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(false);
});

it('can be pressed again after coming back from Google with the back gesture', async () => {
  start.mockReturnValueOnce(new Promise(() => undefined));
  render(<GoogleButton />);
  await press();
  expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(true);
  act(() => void window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true })));
  expect((screen.getByRole('button') as HTMLButtonElement).disabled).toBe(false);
});
