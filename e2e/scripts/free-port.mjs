// Prints a free TCP port on 127.0.0.1 (asks the OS for port 0, then releases it).
import net from 'node:net';

const srv = net.createServer();
srv.listen(0, '127.0.0.1', () => {
  const { port } = srv.address();
  srv.close(() => process.stdout.write(String(port)));
});
