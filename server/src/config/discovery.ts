import { Logger } from '@nestjs/common';
import dgram from 'dgram';
import os from 'os';
import { envGet } from './env';

/**
 * Lets the apps find this server on the local network without anyone typing an address: they
 * broadcast {"kage":"discover"} to UDP DISCOVERY_PORT and every Kage server answers with its name
 * and HTTP port. The app takes the address the answer came from, so it's whatever IP this PC has
 * right now (no fixed address anywhere). Broadcasts stay on the local network.
 *
 * KAGE_DISCOVERY=off turns it off. Started by main.ts once the HTTP server is listening.
 */
export const DISCOVERY_PORT = 18471;

const MAX_REQUEST_BYTES = 512;

export const discoveryStart = (httpPort: number, version: string) => {
  if (/^(0|off|false|no)$/i.test(envGet('DISCOVERY') || '')) return;
  const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  const answer = Buffer.from(JSON.stringify({ kage: 'server', v: 1, name: os.hostname(), port: httpPort, version }));

  socket.on('message', (message, from) => {
    if (message.length > MAX_REQUEST_BYTES) return;
    let request: { kage?: unknown } | null = null;
    try { request = JSON.parse(message.toString('utf8')) as { kage?: unknown }; } catch { return; }
    if (request?.kage !== 'discover') return;
    socket.send(answer, from.port, from.address);
  });
  socket.on('error', (err) => {
    // Another server on this PC (dev and production both up) already answers: not a problem.
    Logger.warn(`Network discovery is off: UDP ${DISCOVERY_PORT} unavailable (${err.message})`, 'Discovery');
    socket.close();
  });
  socket.bind(DISCOVERY_PORT, '0.0.0.0', () => {
    Logger.log(`Apps on the local network can find this server (UDP ${DISCOVERY_PORT})`, 'Discovery');
  });
  socket.unref();
};
