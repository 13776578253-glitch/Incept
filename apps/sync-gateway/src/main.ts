import { createGateway } from './gateway';
import { readGatewayRuntimeConfig, readRpcSecret } from '@incept/dashboard/sync/rpc';

const config = readGatewayRuntimeConfig();
const gateway = createGateway({
  webBase: config.webBase,
  secret: readRpcSecret(),
});

gateway.server.listen(config.port, config.host, () => {
  console.log(JSON.stringify({ event: 'gateway_started' }));
  const address = gateway.server.address() as { port: number };
  process.send?.({ ready: true, port: address.port });
});

// Optional parent-process diagnostics for isolated acceptance; never a network RPC.
process.on('message', message => {
  if (message && typeof message === 'object' && 'op' in message && message.op === 'stats') {
    process.send?.({ stats: gateway.stats() });
  }
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    void gateway.close();
  });
}
