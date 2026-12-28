/** LP-558: a message to the coach outlives the chat's screen, and is never asked twice as two messages. */
const post = jest.fn();
jest.mock('./api', () => ({ ...jest.requireActual('./api'), api: { post: (...args: unknown[]) => post(...args) } }));
jest.mock('./hooks', () => ({ revalidate: jest.fn() }));

import { ApiError, NetworkError } from './api';
import { coachTurn, forgetCoachTurn, sendToCoach, turnLabel } from './coach-turn';

const messages = [{ id: 'a' }, { id: 'b' }];
const idOf = (call: number) => (post.mock.calls[call][1] as { requestId: string }).requestId;
beforeEach(() => {
  forgetCoachTurn();
  post.mockReset();
});

it('keeps the message while it is sent and its answer after', async () => {
  let answer = (_: unknown) => undefined as void;
  post.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  const sent = sendToCoach({ text: 'I ate a burger' });
  expect(coachTurn()).toMatchObject({ state: 'sending', text: 'I ate a burger' });
  await sendToCoach({ text: 'Another while it waits' });
  answer({ messages });
  await sent;
  expect(coachTurn()).toMatchObject({ state: 'answered', messages });
  expect(post).toHaveBeenCalledTimes(1);
});

it('asks again with the same id when the connection drops, and once only', async () => {
  post.mockRejectedValueOnce(new NetworkError()).mockResolvedValueOnce({ messages });
  await sendToCoach({ text: 'Log it' });
  expect(coachTurn()?.state).toBe('answered');
  expect(idOf(1)).toBe(idOf(0));

  post.mockReset();
  post.mockRejectedValue(new NetworkError());
  await sendToCoach({ text: 'Log it' });
  expect(post).toHaveBeenCalledTimes(2);
  expect(coachTurn()).toMatchObject({ state: 'failed', text: 'Log it', error: 'No connection.' });
});

it('does not ask again when the server refused or the phone was offline', async () => {
  post.mockRejectedValue(new NetworkError('No connection.', true));
  await sendToCoach({ text: 'Hi' });
  expect(post).toHaveBeenCalledTimes(1);
  post.mockRejectedValue(new ApiError('Busy', 503));
  await sendToCoach({ text: 'Hi' });
  expect(post).toHaveBeenCalledTimes(2);
  expect(coachTurn()?.error).toBe('Busy');
});

it('drops an answer that arrives after sign-out', async () => {
  let answer = (_: unknown) => undefined as void;
  post.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  const sent = sendToCoach({ text: 'Hi' });
  forgetCoachTurn();
  answer({ messages });
  await sent;
  expect(coachTurn()).toBeNull();
});

it('names what was sent', () => {
  expect(turnLabel({ text: 'Hi', photos: 2 })).toBe('Hi');
  expect(turnLabel({ text: '', photos: 2 })).toBe('2 photos');
  expect(turnLabel({ kind: 'review', text: '', photos: 0 })).toBe('Weekly look-back');
});
