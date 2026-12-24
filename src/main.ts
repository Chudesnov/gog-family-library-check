import { createApp, type Users } from './server.ts';
import { openStore } from './store.ts';

function env(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const users: Users = {
  a: { name: env('USER_A_NAME'), token: env('USER_A_TOKEN') },
  b: { name: env('USER_B_NAME'), token: env('USER_B_TOKEN') },
};
if (users.a.token.length < 43 || users.b.token.length < 43) throw new Error('tokens must be 32+ random bytes');
if (users.a.token === users.b.token) throw new Error('tokens must differ');

const store = openStore(process.env.DB_PATH ?? '/data/library.db');
const server = createApp(store, users);
const port = Number(process.env.PORT ?? 8080);
server.listen(port, '0.0.0.0', () => console.log(`listening on ${port}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(() => {
      store.close();
      process.exit(0);
    });
    server.closeIdleConnections();
  });
}
