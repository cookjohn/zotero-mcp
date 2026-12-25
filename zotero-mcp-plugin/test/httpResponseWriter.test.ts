import { writeHttpResponse } from "../src/modules/httpResponseWriter";

declare const expect: Chai.ExpectStatic;
declare const Cc: any;
declare const Ci: any;

/** Serve one response over a real loopback socket and return what arrived. */
async function roundTrip(body: string): Promise<string> {
  const server = Cc["@mozilla.org/network/server-socket;1"].createInstance(
    Ci.nsIServerSocket,
  );
  server.init(-1, true, -1);
  server.asyncListen({
    onSocketAccepted: async (_socket: any, transport: any) => {
      const input = transport.openInputStream(0, 0, 0);
      const output = transport.openOutputStream(0, 0, 0);
      try {
        while (input.available() === 0) {
          await new Promise((resolve) => setTimeout(resolve, 2));
        }
        const length = new TextEncoder().encode(body).length;
        await writeHttpResponse(
          output,
          `HTTP/1.1 200 OK\r\nConnection: close\r\nContent-Length: ${length}\r\n\r\n`,
          body,
          transport,
        );
      } finally {
        output.close();
        input.close();
      }
    },
    onStopListening() {},
  });
  try {
    const response = await fetch(`http://127.0.0.1:${server.port}/`);
    return await response.text();
  } finally {
    server.close();
  }
}

describe("writeHttpResponse", function () {
  this.timeout(20000);

  it("delivers bodies larger than the socket pipe completely", async function () {
    const body = "全文 text ".repeat(300_000); // about 4 MB of UTF-8
    for (let i = 0; i < 5; i++) {
      const received = await roundTrip(body);
      expect(received.length).to.equal(body.length);
      expect(received === body).to.equal(true);
    }
  });

  it("delivers small and empty bodies", async function () {
    expect(await roundTrip("pong")).to.equal("pong");
    expect(await roundTrip("")).to.equal("");
  });
});
