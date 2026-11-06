/**
 * A TLS-only front for the test database: it answers Postgres' SSLRequest, terminates TLS with the
 * certificate in `testing/tls/` (for `localhost` and `127.0.0.1`, signed by `ca.pem`), and pipes the
 * plain protocol to the database. A client that doesn't ask for TLS is cut off.
 *
 * The certificates are valid for a hundred years. To make them again, in `testing/tls/` (with
 * `san.ext` holding `subjectAltName=DNS:localhost,IP:127.0.0.1`):
 *
 *   openssl req -x509 -newkey rsa:2048 -nodes -keyout ca-key.pem -out ca.pem -days 36500 -subj "/CN=dataembed test CA"
 *   openssl req -newkey rsa:2048 -nodes -keyout server-key.pem -out server.csr -subj "/CN=localhost"
 *   openssl x509 -req -in server.csr -CA ca.pem -CAkey ca-key.pem -CAcreateserial -out server.pem -days 36500 -extfile san.ext
 *   openssl req -x509 -newkey rsa:2048 -nodes -keyout other-ca-key.pem -out other-ca.pem -days 36500 -subj "/CN=another test CA"
 *   rm ca-key.pem other-ca-key.pem server.csr ca.srl san.ext
 */
import { once } from "node:events";
import { readFileSync } from "node:fs";
import type { AddressInfo, Socket } from "node:net";
import { connect, createServer } from "node:net";
import { TLSSocket } from "node:tls";

const fixture = (name: string) => readFileSync(new URL(`tls/${name}`, import.meta.url), "utf-8");

/** The CA that signed the server's certificate. */
export const TEST_CA = fixture("ca.pem");
/** A CA that signed nothing the server shows. */
export const OTHER_CA = fixture("other-ca.pem");

/** Postgres' SSLRequest: a length of 8, then the code 80877103. */
const SSL_REQUEST = Buffer.from([0, 0, 0, 8, 4, 210, 22, 47]);

export interface TlsServer {
  /** Ends every connection and stops listening. */
  close: () => Promise<void>;
  port: number;
}

/** Starts the front on a free local port, in front of `target` (a postgres:// URL's host). */
export const startTlsServer = async (target: {
  host: string;
  port: number;
}): Promise<TlsServer> => {
  const cert = fixture("server.pem");
  const key = fixture("server-key.pem");
  const sockets = new Set<Socket>();
  const track = (socket: Socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.on("error", () => null);
  };

  const server = createServer((client) => {
    track(client);
    client.once("data", (first) => {
      if (!first.equals(SSL_REQUEST)) {
        client.destroy();
        return;
      }
      client.write("S");
      const secure = new TLSSocket(client, { cert, isServer: true, key });
      const upstream = connect(target.port, target.host);
      track(secure);
      track(upstream);
      secure.once("close", () => upstream.destroy());
      upstream.once("close", () => secure.destroy());
      secure.pipe(upstream).pipe(secure);
    });
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  // SAFETY: a TCP server listening on a host and port reports an AddressInfo.
  const { port } = server.address() as AddressInfo;

  return {
    close: async () => {
      for (const socket of sockets) {
        socket.destroy();
      }
      server.close();
      await once(server, "close");
    },
    port,
  };
};
