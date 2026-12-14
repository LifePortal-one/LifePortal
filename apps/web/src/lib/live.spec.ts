import { liveUrl, reconnectDelay } from './live';

it('connects straight to the API, as a websocket', () => {
  expect(liveUrl('https://api.lifeportal.one/api')).toBe('wss://api.lifeportal.one/api/live');
  expect(liveUrl('http://localhost:3333/api')).toBe('ws://localhost:3333/api/live');
});

it('waits longer after each failed attempt, up to half a minute', () => {
  expect(reconnectDelay(0, 0.5)).toBe(1000);
  expect(reconnectDelay(3, 0.5)).toBe(8000);
  expect(reconnectDelay(10, 0.5)).toBe(30000);
  expect(reconnectDelay(0, 0)).toBe(750);
});
