// Starts a throwaway in-memory MongoDB (mongodb-memory-server), writes its URI to the file given
// as the first argument, and keeps running until it gets SIGTERM/SIGINT. All data lives in a temp
// folder that is deleted on stop: the tests never touch a real database.
import { writeFileSync } from 'node:fs';
import { MongoMemoryServer } from 'mongodb-memory-server';

const uriFile = process.argv[2];
if (!uriFile) {
  console.error('usage: node mongo.mjs <uri-file>');
  process.exit(2);
}

const server = await MongoMemoryServer.create({
  instance: { ip: '127.0.0.1', dbName: 'e2e-order-center' },
});
const uri = server.getUri('e2e-order-center');
if (/ordercenteriq\.com/i.test(uri) || !/127\.0\.0\.1|localhost/.test(uri)) {
  console.error('Refusing: the e2e database must be local and in-memory, got', uri);
  await server.stop();
  process.exit(1);
}
writeFileSync(uriFile, uri);
console.log('[e2e-mongo] in-memory MongoDB ready at', uri);

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  try { await server.stop({ doCleanup: true, force: true }); } catch (e) { /* already gone */ }
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
process.on('SIGHUP', stop);
// Stay alive
setInterval(() => {}, 1 << 30);
