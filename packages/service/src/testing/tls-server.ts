import { lookup } from "node:dns/promises";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { Server, Socket } from "node:net";
import { connect, createServer } from "node:net";
import { TLSSocket } from "node:tls";

import { z } from "zod";

const listeningAddress = z.object({ port: z.number() });

const fixture = (name: string) => readFileSync(new URL(`tls/${name}`, import.meta.url), "utf-8");

export const TEST_CA = fixture("ca.pem");
export const OTHER_CA = fixture("other-ca.pem");

const SSL_REQUEST = Buffer.from([0, 0, 0, 8, 4, 210, 22, 47]);

export interface TlsServer {
  close: () => Promise<void>;
  port: number;
}

const loopbackHosts = async () => {
  const resolved = await lookup("localhost", { all: true, order: "verbatim" });

  return [...new Set(["127.0.0.1", ...resolved.map(({ address }) => address)])];
};

const listening = async (server: Server, port: number, host: string) => {
  server.listen(port, host);
  await once(server, "listening");

  return server;
};

export const startTlsServer = async (target: { host: string; port: number }) => {
  const cert = fixture("server.pem");
  const key = fixture("server-key.pem");
  const sockets = new Set<Socket>();

  const track = (socket: Socket) => {
    sockets.add(socket);
    socket.once("close", () => {
      sockets.delete(socket);
    });
    socket.on("error", () => {
      socket.destroy();
    });
  };

  const accept = (client: Socket) => {
    track(client);
    client.once("data", (first) => {
      if (!Buffer.isBuffer(first) || !first.equals(SSL_REQUEST)) {
        client.destroy();

        return;
      }

      client.write("S");
      const secure = new TLSSocket(client, { cert, isServer: true, key });
      const upstream = connect(target.port, target.host);
      track(secure);
      track(upstream);
      secure.once("close", () => {
        upstream.destroy();
      });
      upstream.once("close", () => {
        secure.destroy();
      });
      secure.pipe(upstream).pipe(secure);
    });
  };

  const [first, ...others] = await loopbackHosts();
  const primary = await listening(createServer(accept), 0, first ?? "127.0.0.1");
  const { port } = listeningAddress.parse(primary.address());

  const servers = [
    primary,
    ...(await Promise.all(
      others.map(async (host) => await listening(createServer(accept), port, host)),
    )),
  ];

  return {
    close: async () => {
      for (const socket of sockets) {
        socket.destroy();
      }

      await Promise.all(
        servers.map(async (server) => {
          server.close();
          await once(server, "close");
        }),
      );
    },
    port,
  };
};
